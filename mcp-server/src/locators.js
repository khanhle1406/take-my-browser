/**
 * Pure JavaScript expression and function builders evaluated inside target pages
 * and frames via CDP Runtime.evaluate / Runtime.callFunctionOn.
 *
 * Clean-room implementation supporting open Shadow DOM piercing, chained locators,
 * same-origin iframe traversal, viewport-clamped hit-testing, semantic value setting,
 * coordinate element inspection, and compact DOM snapshots.
 */

const SHARED_DOM_HELPERS = `
  const INTERACTIVE_SELECTOR = [
    "button", "a[href]", "input", "select", "textarea", "summary",
    '[role="button"]', '[role="checkbox"]', '[role="combobox"]', '[role="link"]',
    '[role="listbox"]', '[role="menuitem"]', '[role="option"]', '[role="radio"]',
    '[role="slider"]', '[role="spinbutton"]', '[role="switch"]', '[role="tab"]',
    '[role="textbox"]', '[tabindex]:not([tabindex="-1"])'
  ].join(",");

  const isVisibleEl = (el) => {
    if (!el || el.nodeType !== 1) return false;
    const win = el.ownerDocument?.defaultView || window;
    const style = win.getComputedStyle(el);
    const isCustomControl = el.tagName === "INPUT" && ["checkbox", "radio", "file"].includes((el.getAttribute("type") || "").toLowerCase());
    const opacity = parseFloat(style?.opacity ?? "1");
    if (!style || style.display === "none" || style.visibility === "hidden" || (Number.isFinite(opacity) && opacity < 0.05 && !isCustomControl)) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    if (style.position === "fixed" && !isCustomControl) {
      const vw = win.innerWidth || 1280;
      const vh = win.innerHeight || 800;
      if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= vw || rect.top >= vh) return false;
    }
    return true;
  };

  const collectShadowRoots = (root) => {
    const roots = [];
    const seen = new Set();
    const walk = (scope) => {
      if (!scope || seen.has(scope)) return;
      seen.add(scope);
      const doc = scope.ownerDocument || (scope.nodeType === 9 ? scope : document);
      if (typeof doc.createTreeWalker === "function" && typeof NodeFilter !== "undefined") {
        const tw = doc.createTreeWalker(scope, NodeFilter.SHOW_ELEMENT);
        for (let cur = scope.nodeType === 1 ? scope : tw.nextNode(); cur; cur = tw.nextNode()) {
          if (cur.shadowRoot && !seen.has(cur.shadowRoot)) {
            roots.push(cur.shadowRoot);
            walk(cur.shadowRoot);
          }
        }
        return;
      }
      const stack = [scope];
      while (stack.length > 0) {
        const cur = stack.pop();
        if (!cur) continue;
        if (cur.nodeType === 1 && cur.shadowRoot && !seen.has(cur.shadowRoot)) {
          roots.push(cur.shadowRoot);
          stack.push(cur.shadowRoot);
        }
        const children = cur.children || (cur.documentElement ? [cur.documentElement] : null);
        if (children) {
          for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
        }
      }
    };
    walk(root);
    return roots;
  };

  const deepElements = (root) => {
    const out = [];
    const stack = [root];
    const seen = new Set();
    while (stack.length > 0) {
      const cur = stack.pop();
      if (!cur || seen.has(cur)) continue;
      seen.add(cur);
      if (cur.nodeType === 1) {
        out.push(cur);
        if (cur.shadowRoot) stack.push(cur.shadowRoot);
      }
      const children = cur.children || (cur.documentElement ? [cur.documentElement] : null);
      if (children) {
        for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
      } else if (cur.childNodes) {
        for (let i = cur.childNodes.length - 1; i >= 0; i--) {
          if (cur.childNodes[i].nodeType === 1) stack.push(cur.childNodes[i]);
        }
      }
    }
    return out;
  };

  const querySelectorAllDeep = (root, css) => {
    const matches = [];
    const seen = new Set();
    const runScope = (scope, isRoot) => {
      try {
        for (const el of scope.querySelectorAll(css)) {
          if (!seen.has(el)) { seen.add(el); matches.push(el); }
        }
      } catch (err) {
        if (isRoot) throw err;
      }
    };
    runScope(root, true);
    const shadows = collectShadowRoots(root);
    for (let i = 0; i < shadows.length; i++) runScope(shadows[i], false);
    return matches;
  };

  const implicitRoleOf = (el) => {
    const explicit = el.getAttribute("role");
    if (explicit) return explicit.trim().toLowerCase().split(/\\s+/)[0];
    const tag = el.tagName.toLowerCase();
    if (tag === "a" && el.hasAttribute("href")) return "link";
    if (tag === "area" && el.hasAttribute("href")) return "link";
    if (tag === "button" || tag === "summary") return "button";
    if (tag === "select") return el.multiple || Number(el.size) > 1 ? "listbox" : "combobox";
    if (tag === "textarea") return "textbox";
    if (tag === "option") return "option";
    if (tag === "img") return "img";
    if (tag === "nav") return "navigation";
    if (tag === "main") return "main";
    if (tag === "header") return "banner";
    if (tag === "footer") return "contentinfo";
    if (tag === "aside") return "complementary";
    if (tag === "form") return "form";
    if (tag === "dialog") return "dialog";
    if (tag === "ul" || tag === "ol") return "list";
    if (tag === "li") return "listitem";
    if (tag === "table") return "table";
    if (tag === "tr") return "row";
    if (tag === "th") return "columnheader";
    if (tag === "td") return "cell";
    if (/^h[1-6]$/.test(tag)) return "heading";
    if (tag === "input") {
      const type = (el.getAttribute("type") || "text").toLowerCase();
      if (["button", "submit", "reset", "image"].includes(type)) return "button";
      if (type === "checkbox") return "checkbox";
      if (type === "radio") return "radio";
      if (type === "range") return "slider";
      if (type === "number") return "spinbutton";
      if (type === "search") return "searchbox";
      if (type === "hidden") return "";
      return "textbox";
    }
    return "";
  };

  const LABELABLE_TAGS = new Set(["input", "textarea", "select", "button", "meter", "output", "progress"]);
  const LABELABLE_ROLES = new Set([
    "textbox", "searchbox", "spinbutton", "combobox", "listbox", "checkbox", "radio", "switch", "slider",
  ]);

  const labelTextFor = (el) => {
    if (!el || !el.tagName) return "";
    const tag = el.tagName.toLowerCase();
    if (tag === "label") return "";
    const doc = el.ownerDocument || document;
    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) {
      const text = labelledBy.split(/\\s+/).map((id) => doc.getElementById(id)?.innerText || doc.getElementById(id)?.textContent || "").join(" ").replace(/\\s+/g, " ").trim();
      if (text) return text;
    }
    if (el.labels && el.labels.length > 0) {
      const text = Array.from(el.labels).map((l) => l.innerText || l.textContent || "").join(" ").replace(/\\s+/g, " ").trim();
      if (text) return text;
    }
    const isLabelable = LABELABLE_TAGS.has(tag) || Boolean(el.isContentEditable) || LABELABLE_ROLES.has(implicitRoleOf(el));
    if (isLabelable) {
      const parentLabel = el.parentElement?.closest("label");
      if (parentLabel) {
        const text = (parentLabel.innerText || parentLabel.textContent || "").replace(/\\s+/g, " ").trim();
        if (text) return text;
      }
    }
    return "";
  };

  const stripZw = (s) => String(s || "").replace(/[\\u200B-\\u200D\\uFEFF]/g, "");

  const accessibleNameOf = (el) => {
    const aria = el.getAttribute("aria-label");
    if (aria && stripZw(aria).trim()) return stripZw(aria).trim();
    const lbl = labelTextFor(el);
    if (lbl && stripZw(lbl).trim()) return stripZw(lbl).trim();
    const tag = el.tagName.toLowerCase();
    if (tag === "input" && ["button", "submit", "reset"].includes((el.type || "").toLowerCase())) {
      if (el.value) return stripZw(el.value).trim();
    }
    const text = stripZw(el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim();
    if (text) return text;
    return stripZw(
      el.getAttribute("placeholder") ||
      el.getAttribute("aria-placeholder") ||
      el.getAttribute("data-placeholder") ||
      el.getAttribute("title") ||
      el.getAttribute("alt") ||
      el.value ||
      ""
    ).trim();
  };

  const elementFromPointDeep = (doc, x, y) => {
    let hit = doc.elementFromPoint(x, y);
    while (hit && hit.shadowRoot) {
      const inner = hit.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === hit) break;
      hit = inner;
    }
    return hit;
  };

  const tryFillRichEditor = (el, assigned, inputType = "insertText") => {
    if (!el) return false;
    const win = el.ownerDocument?.defaultView || window;
    const setNativeValue = (node, val) => {
      if (!node || !("value" in node)) return;
      const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), "value");
      if (desc?.set) desc.set.call(node, val); else node.value = val;
      node.dispatchEvent?.(new Event("input", { bubbles: true }));
      node.dispatchEvent?.(new Event("change", { bubbles: true }));
    };
    try {
      const cke = win?.CKEDITOR?.instances;
      if (cke && typeof cke === "object") {
        const ckeRoot = el.closest?.(".cke");
        for (const inst of Object.values(cke)) {
          if (inst && (inst.element?.$ === el || (el.id && inst.name === el.id) || (el.name && inst.name === el.name) || (ckeRoot && inst.container?.$ === ckeRoot))) {
            const targetEl = inst.element?.$ || (el.tagName === "TEXTAREA" ? el : null);
            const syncTextarea = () => {
              try { inst.updateElement?.(); } catch (_e) {}
              try {
                const current = typeof inst.getData === "function" ? inst.getData() : assigned;
                if (targetEl && "value" in targetEl && targetEl.value !== current) {
                  setNativeValue(targetEl, current);
                }
              } catch (_e) {}
            };
            const isAsyncSetData = typeof inst.setData === "function" &&
              (typeof inst.once === "function" || inst.setData.length >= 2) &&
              typeof Promise === "function";
            if (isAsyncSetData) {
              return new Promise((resolve) => {
                let settled = false;
                let timer = null;
                const finish = () => {
                  if (settled) return;
                  settled = true;
                  if (timer !== null && typeof clearTimeout === "function") clearTimeout(timer);
                  syncTextarea();
                  resolve(true);
                };
                try { inst.once?.("dataReady", finish); } catch (_e) {}
                try {
                  inst.setData(assigned, finish);
                } catch (_e) {
                  finish();
                  return;
                }
                syncTextarea();
                if (!settled && typeof setTimeout === "function") {
                  timer = setTimeout(finish, 300);
                } else if (!settled) {
                  finish();
                }
              });
            }
            inst.setData?.(assigned);
            syncTextarea();
            return true;
          }
        }
      }
    } catch (_e) {}
    try {
      const ck5 = el.ckeditorInstance || el.closest?.(".ck-editor__editable")?.ckeditorInstance;
      if (ck5 && typeof ck5.setData === "function") {
        ck5.setData(assigned);
        ck5.updateSourceElement?.();
        if ("value" in el) {
          const current = typeof ck5.getData === "function" ? ck5.getData() : assigned;
          if (el.value !== current) setNativeValue(el, current);
        }
        return true;
      }
    } catch (_e) {}
    try {
      const tiny = el.id ? win?.tinymce?.get?.(el.id) : null;
      if (tiny && typeof tiny.setContent === "function") {
        tiny.setContent(assigned);
        tiny.save?.();
        if ("value" in el && typeof tiny.getContent === "function") {
          const current = tiny.getContent();
          if (el.value !== current) setNativeValue(el, current);
        }
        return true;
      }
    } catch (_e) {}
    try {
      const quill = el.__quill || el.closest?.(".ql-container")?.__quill;
      if (quill && typeof quill.setText === "function") {
        quill.setText(assigned);
        return true;
      }
    } catch (_e) {}
    if (el.isContentEditable) {
      el.focus?.();
      el.textContent = assigned;
      el.dispatchEvent?.(typeof InputEvent === "function"
        ? new InputEvent("input", { bubbles: true, composed: true, data: assigned, inputType })
        : new Event("input", { bubbles: true, composed: true }));
      el.dispatchEvent?.(new Event("change", { bubbles: true }));
      return true;
    }
    return false;
  };
`;

const SHARED_LOCATOR_RESOLVER = `
  const parseRegexLiteral = (token) => {
    const t = String(token || "").trim();
    if (!t.startsWith("/")) return null;
    const lastSlash = t.lastIndexOf("/");
    if (lastSlash <= 0) return null;
    const flags = t.slice(lastSlash + 1);
    if (!/^[dgimsuvy]*$/.test(flags)) return null;
    return new RegExp(t.slice(1, lastSlash), flags);
  };

  const splitPipeline = (input) => {
    const parts = [];
    let cur = "";
    let quote = null;
    let escaped = false;
    let parenDepth = 0;
    for (let i = 0; i < input.length; i++) {
      const ch = input[i];
      if (escaped) {
        cur += ch;
        escaped = false;
        continue;
      }
      if (quote) {
        cur += ch;
        if (ch === "\\\\") escaped = true;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        cur += ch;
        continue;
      }
      if (ch === "/" && /(?:text|name|has-text|has-not-text|label|placeholder|alt|title)=$/.test(cur)) {
        cur += ch;
        let rxEsc = false;
        while (++i < input.length) {
          const rch = input[i];
          cur += rch;
          if (rxEsc) { rxEsc = false; continue; }
          if (rch === "\\\\") { rxEsc = true; continue; }
          if (rch === "/") break;
        }
        while (i + 1 < input.length && /[dgimsuvy]/.test(input[i + 1])) {
          cur += input[++i];
        }
        continue;
      }
      if (ch === "(") {
        parenDepth++;
        cur += ch;
        continue;
      }
      if (ch === ")" && parenDepth > 0) {
        parenDepth--;
        cur += ch;
        continue;
      }
      if (parenDepth === 0 && ch === ">" && input[i + 1] === ">") {
        parts.push(cur.trim());
        cur = "";
        i++;
        continue;
      }
      cur += ch;
    }
    if (cur.trim()) parts.push(cur.trim());
    return parts.filter(Boolean);
  };

  const unquote = (s) => {
    const t = s.trim();
    if (t.startsWith('"') && t.endsWith('"')) {
      try { return JSON.parse(t); } catch { return t.slice(1, -1); }
    }
    if (t.startsWith("'") && t.endsWith("'")) {
      return t.slice(1, -1).replace(/\\\\(['\\\\])/g, "$1");
    }
    return t;
  };

  const parseValueMatcher = (rawSpec, defaultExactWhenUnflagged) => {
    const trimmed = String(rawSpec || "").trim();
    const flagMatch = /^(.*?)\\[exact=(true|false)\\]$/.exec(trimmed);
    const hasExactFlag = Boolean(flagMatch);
    const explicitExact = flagMatch?.[2] === "true";
    const body = (flagMatch ? flagMatch[1] : trimmed).trim();
    const regex = parseRegexLiteral(body);
    if (regex) {
      return {
        regex,
        exact: false,
        target: "",
        targetLower: "",
        test: (val) => regex.test(String(val || "")),
      };
    }
    const hadQuotes = (body.startsWith('"') && body.endsWith('"')) || (body.startsWith("'") && body.endsWith("'"));
    const target = unquote(body);
    const targetLower = target.toLowerCase();
    const exact = hasExactFlag ? explicitExact : (hadQuotes || defaultExactWhenUnflagged);
    return {
      regex: null,
      exact,
      target,
      targetLower,
      test: (val) => {
        const s = String(val || "").trim();
        return exact ? s === target : s.toLowerCase().includes(targetLower);
      },
    };
  };

  const ROLE_HINT_SELECTORS = {
    button: 'button,summary,input[type="button"],input[type="submit"],input[type="reset"],input[type="image"],[role="button"]',
    link: 'a[href],area[href],[role="link"]',
    textbox: 'textarea,input:not([type]),input[type="text"],input[type="email"],input[type="password"],input[type="search"],input[type="tel"],input[type="url"],[role="textbox"]',
    checkbox: 'input[type="checkbox"],[role="checkbox"]',
    radio: 'input[type="radio"],[role="radio"]',
    combobox: 'select,[role="combobox"]',
    listbox: 'select,[role="listbox"]',
    option: 'option,[role="option"]',
    heading: 'h1,h2,h3,h4,h5,h6,[role="heading"]',
    tab: '[role="tab"]',
    listitem: 'li,[role="listitem"]',
    row: 'tr,[role="row"]',
    cell: 'td,[role="cell"]',
    columnheader: 'th,[role="columnheader"]',
    img: 'img,[role="img"]',
    dialog: 'dialog,[role="dialog"]',
    navigation: 'nav,[role="navigation"]',
    main: 'main,[role="main"]',
    form: 'form,[role="form"]',
    menuitem: '[role="menuitem"]',
    switch: '[role="switch"]',
    slider: 'input[type="range"],[role="slider"]',
    spinbutton: 'input[type="number"],[role="spinbutton"]',
  };

  const ANY_INTERACTIVE_SELECTOR = [
    "button", "a[href]", "summary",
    'input[type="button"]', 'input[type="submit"]', 'input[type="reset"]', 'input[type="radio"]',
    '[role="button"]', '[role="link"]', '[role="menuitem"]', '[role="option"]',
    '[role="tab"]', '[role="radio"]', '[role="gridcell"]', '[role="checkbox"]',
    '[role="switch"]', '[role="combobox"]', '[tabindex]:not([tabindex="-1"])', '[onclick]'
  ].join(",");

  const ACTIVE_OVERLAY_SELECTOR = [
    '[role="dialog"]', '[role="alertdialog"]', '[role="menu"]', '[role="listbox"]',
    ".MuiDialog-root", ".MuiModal-root", ".MuiPopover-root", ".MuiPopper-root",
    "[data-radix-popper-content-wrapper]"
  ].join(",");

  const isFixedHighZOverlay = (el) => {
    if (!el || el.nodeType !== 1) return false;
    const win = el.ownerDocument?.defaultView || window;
    let cur = el;
    for (let depth = 0; cur && cur.nodeType === 1 && depth < 12; cur = cur.parentElement, depth++) {
      if (cur === document.body || cur === document.documentElement) break;
      const cs = win.getComputedStyle?.(cur);
      if (!cs || cs.position !== "fixed") continue;
      const z = Number.parseInt(cs.zIndex, 10);
      if (!Number.isFinite(z) || z < 40) continue;
      const r = cur.getBoundingClientRect();
      if (r.width >= 200 && r.height >= 120 && isVisibleEl(cur)) return true;
    }
    return false;
  };

  const filterActiveOverlay = (list) => {
    if (!Array.isArray(list) || list.length <= 1) return list;
    const inActiveOverlay = list.filter((el) => {
      const ov = el.closest?.(ACTIVE_OVERLAY_SELECTOR);
      return Boolean(ov && isVisibleEl(ov));
    });
    if (inActiveOverlay.length > 0 && inActiveOverlay.length < list.length) return inActiveOverlay;
    const inFixedModal = list.filter((el) => isFixedHighZOverlay(el));
    return inFixedModal.length > 0 && inFixedModal.length < list.length ? inFixedModal : list;
  };

  const COMPAT_CLICK_ROLES = new Set(["button", "link", "menuitem", "option", "radio", "tab", "gridcell", "switch"]);

  const parseCompatRoleQuery = (rawExpr) => {
    const trimmed = String(rawExpr || "").trim();
    if (!trimmed.startsWith("role=") || trimmed.includes(">>")) return null;
    const roleHead = /^role=([a-zA-Z0-9_-]+)/.exec(trimmed);
    if (!roleHead) return null;
    const role = roleHead[1].toLowerCase();
    if (!COMPAT_CLICK_ROLES.has(role)) return null;
    let rest = trimmed.slice(roleHead[0].length);
    const attrs = Object.create(null);
    while (rest.length > 0) {
      const m = /^\\[([a-zA-Z0-9_-]+)=("(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|\\/(?:\\\\.|[^/])+\\/[dgimsuvy]*|[^\\]]+)\\]/.exec(rest);
      if (!m) return null;
      const k = m[1];
      if (k !== "name" && k !== "exact") return null;
      attrs[k] = m[2];
      rest = rest.slice(m[0].length);
    }
    if (attrs.name === undefined) return null;
    const nameRegex = parseRegexLiteral(attrs.name);
    const name = nameRegex ? undefined : unquote(attrs.name);
    const exact = attrs.exact !== "false";
    return { role, nameRegex, name, exact };
  };

  const isCursorPointerInteractive = (el) => {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName?.toLowerCase();
    if (tag === "html" || tag === "body") return false;
    const win = el.ownerDocument?.defaultView || window;
    const cs = win.getComputedStyle(el);
    return Boolean(cs && cs.cursor === "pointer");
  };

  const extractLooseNameQuery = (rawExpr) => {
    const steps = splitPipeline(String(rawExpr || ""));
    if (steps.length === 0) return null;
    let leaf = steps[steps.length - 1];
    if (leaf === "first" || leaf === "last" || /^nth=-?\\d+$/.test(leaf)) {
      leaf = steps.length >= 2 ? steps[steps.length - 2] : "";
    }
    if (!leaf) return null;
    if (leaf.startsWith("any=")) {
      const m = parseValueMatcher(leaf.slice(4), false);
      if (m.regex) return { regex: m.regex, kind: "any", fromAny: true };
      return m.target ? { target: m.target, kind: "any", fromAny: true } : null;
    }
    if (leaf.startsWith("text=")) {
      const m = parseValueMatcher(leaf.slice(5), false);
      if (m.regex) return { regex: m.regex, kind: "text", fromAny: false };
      return m.exact || !m.target ? null : { target: m.target, kind: "text", fromAny: false };
    }
    if (leaf.startsWith("role=")) {
      const m = /^([a-zA-Z0-9_-]+)([\\s\\S]*)$/.exec(leaf.slice(5));
      if (!m) return null;
      let rest = m[2];
      let rawName = null;
      let exactFlag = null;
      while (rest.length > 0) {
        const attr = /^\\[([a-zA-Z0-9_-]+)=("(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|\\/(?:\\\\.|[^/])+\\/[dgimsuvy]*|[^\\]]+)\\]/.exec(rest);
        if (!attr) break;
        if (attr[1] === "name") rawName = attr[2];
        if (attr[1] === "exact") exactFlag = attr[2];
        rest = rest.slice(attr[0].length);
      }
      if (!rawName) return null;
      if (rawName.startsWith("/")) {
        const regex = parseRegexLiteral(rawName);
        return regex ? { regex, kind: "role", fromAny: false } : null;
      }
      if (exactFlag !== "false") return null;
      const target = unquote(rawName);
      return target ? { target, kind: "role", fromAny: false } : null;
    }
    return null;
  };

  const querySingle = (scope, step) => {
    if (step.startsWith("any=")) {
      const matcher = parseValueMatcher(step.slice(4), false);
      const matchesVal = (el) => {
        const name = accessibleNameOf(el);
        if (name && matcher.test(name)) return true;
        const txt = stripZw(el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim();
        return Boolean(txt && txt.length <= 160 && matcher.test(txt));
      };
      const out = [];
      const seen = new Set();
      for (const el of querySelectorAllDeep(scope, ANY_INTERACTIVE_SELECTOR)) {
        if (!seen.has(el) && matchesVal(el)) {
          seen.add(el);
          out.push(el);
        }
      }
      const ariaExtra = querySelectorAllDeep(scope, "[aria-label]");
      for (const el of ariaExtra) {
        if (!seen.has(el) && matchesVal(el)) {
          seen.add(el);
          out.push(el);
        }
      }
      if (out.length === 0) {
        const pointerLeaves = deepElements(scope).filter((el) => {
          if (seen.has(el) || !isCursorPointerInteractive(el) || !matchesVal(el)) return false;
          return !Array.from(el.children || []).some((ch) => isCursorPointerInteractive(ch) && matchesVal(ch));
        });
        for (const el of pointerLeaves) {
          seen.add(el);
          out.push(el);
        }
      }
      if (out.length > 1) {
        return out.filter((el) => !out.some((other) => other !== el && typeof el.contains === "function" && el.contains(other)));
      }
      return out;
    }
    if (step.startsWith("text=")) {
      const matcher = parseValueMatcher(step.slice(5), false);
      const { regex, exact, target, targetLower } = matcher;
      const matchesText = (val) => regex ? regex.test(val) : (exact ? val === target : val.toLowerCase().includes(targetLower));
      const leafTextMatches = [];
      const doc = scope.ownerDocument || (scope.nodeType === 9 ? scope : document);
      if ((regex || target !== "") && typeof doc.createTreeWalker === "function" && typeof NodeFilter !== "undefined") {
        const candidateSet = new Set();
        const collectTextMatches = (treeScope) => {
          const tw = doc.createTreeWalker(treeScope, NodeFilter.SHOW_TEXT);
          for (let tn = tw.nextNode(); tn; tn = tw.nextNode()) {
            const raw = tn.nodeValue;
            if (!raw || !raw.trim()) continue;
            if (!regex && !(exact ? raw.includes(target) : raw.toLowerCase().includes(targetLower))) continue;
            let el = tn.parentElement;
            for (let hops = 0; el && el.nodeType === 1 && hops < 4; hops++, el = el.parentElement) {
              candidateSet.add(el);
              if (el === treeScope) break;
            }
          }
        };
        collectTextMatches(scope);
        const shadows = collectShadowRoots(scope);
        for (let i = 0; i < shadows.length; i++) collectTextMatches(shadows[i]);
        for (const el of candidateSet) {
          const val = (el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim();
          if (matchesText(val)) leafTextMatches.push(el);
        }
        if (leafTextMatches.length > 0 || !regex) {
          return leafTextMatches.filter((el) => !Array.from(el.children || []).some((child) => {
            const val = (child.innerText || child.textContent || "").replace(/\\s+/g, " ").trim();
            return matchesText(val);
          }));
        }
      }
      const all = deepElements(scope).filter((el) => {
        const val = (el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim();
        return matchesText(val);
      });
      return all.filter((el) => !Array.from(el.children || []).some((child) => {
        const val = (child.innerText || child.textContent || "").replace(/\\s+/g, " ").trim();
        return matchesText(val);
      }));
    }
    if (step.startsWith("role=")) {
      const roleHead = /^([a-zA-Z0-9_-]+)/.exec(step.slice(5));
      if (!roleHead) throw new Error("Invalid role locator: " + step);
      const role = roleHead[1].toLowerCase();
      let rest = step.slice(5 + roleHead[1].length);
      const attrs = Object.create(null);
      while (rest.length > 0) {
        const m = /^\\[([a-zA-Z0-9_-]+)=("(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|\\/(?:\\\\.|[^/])+\\/[dgimsuvy]*|[^\\]]+)\\]/.exec(rest);
        if (!m) throw new Error("Invalid role locator: " + step);
        attrs[m[1]] = m[2];
        rest = rest.slice(m[0].length);
      }
      const nameRegex = attrs.name ? parseRegexLiteral(attrs.name) : null;
      const name = !nameRegex && attrs.name !== undefined ? unquote(attrs.name) : undefined;
      const exact = attrs.exact !== "false";
      const hintSel = ROLE_HINT_SELECTORS[role];
      const candidates = hintSel ? querySelectorAllDeep(scope, hintSel) : deepElements(scope);
      return candidates.filter((el) => {
        if (implicitRoleOf(el) !== role) return false;
        if (attrs.level !== undefined) {
          const tagLvl = /^H([1-6])$/.exec(el.tagName || "");
          const lvl = el.getAttribute("aria-level") || (tagLvl ? tagLvl[1] : null);
          if (String(lvl) !== String(attrs.level)) return false;
        }
        if (attrs.checked !== undefined) {
          const ariaC = el.getAttribute("aria-checked");
          const actualC = ariaC !== null ? ariaC === "true" : Boolean(el.checked);
          if (String(actualC) !== attrs.checked) return false;
        }
        if (attrs.selected !== undefined) {
          const actualS = el.getAttribute("aria-selected") === "true" || Boolean(el.selected);
          if (String(actualS) !== attrs.selected) return false;
        }
        if (attrs.expanded !== undefined) {
          const actualE = el.getAttribute("aria-expanded") === "true" || (el.tagName === "DETAILS" && el.open);
          if (String(actualE) !== attrs.expanded) return false;
        }
        if (attrs.pressed !== undefined) {
          const actualP = el.getAttribute("aria-pressed") === "true";
          if (String(actualP) !== attrs.pressed) return false;
        }
        if (attrs.disabled !== undefined) {
          const actualD = isDisabledEl(el);
          if (String(actualD) !== attrs.disabled) return false;
        }
        if (nameRegex) return nameRegex.test(accessibleNameOf(el));
        if (name === undefined) return true;
        const actual = accessibleNameOf(el);
        return exact ? actual === name : actual.toLowerCase().includes(name.toLowerCase());
      });
    }
    if (step.startsWith("testid=")) {
      const id = unquote(step.slice(7));
      const escaped = CSS.escape(id);
      return querySelectorAllDeep(scope, '[data-testid="' + escaped + '"],[data-test-id="' + escaped + '"],[data-test="' + escaped + '"]');
    }
    if (step.startsWith("label=")) {
      const matcher = parseValueMatcher(step.slice(6), true);
      const out = [];
      const seen = new Set();
      for (const el of querySelectorAllDeep(scope, '[aria-label],[aria-labelledby],input,select,textarea,button,[role="textbox"],[role="combobox"]')) {
        if (!seen.has(el) && (matcher.test(labelTextFor(el)) || matcher.test(el.getAttribute("aria-label") || ""))) {
          seen.add(el);
          out.push(el);
        }
      }
      if (out.length > 0) return out;
      return deepElements(scope).filter((el) => matcher.test(labelTextFor(el)) || matcher.test(el.getAttribute("aria-label") || ""));
    }
    if (step.startsWith("placeholder=")) {
      const rawSpec = step.slice(12);
      const matcher = parseValueMatcher(rawSpec, true);
      const getPh = (el) => el.getAttribute("placeholder") || el.getAttribute("aria-placeholder") || el.getAttribute("data-placeholder") || "";
      return querySelectorAllDeep(scope, "[placeholder],[aria-placeholder],[data-placeholder]").filter((el) => matcher.test(getPh(el)));
    }
    if (step.startsWith("alt=")) {
      const matcher = parseValueMatcher(step.slice(4), false);
      return querySelectorAllDeep(scope, "[alt]").filter((el) => matcher.test(el.getAttribute("alt") || ""));
    }
    if (step.startsWith("title=")) {
      const matcher = parseValueMatcher(step.slice(6), false);
      return querySelectorAllDeep(scope, "[title]").filter((el) => matcher.test(el.getAttribute("title") || ""));
    }
    const rawCss = step.startsWith("css=") ? step.slice(4) : step;
    const textPseudoMatch = /^(.*?):(has-text|text|text-is)\\(([\\s\\S]*)\\)\\s*$/.exec(rawCss);
    if (textPseudoMatch) {
      const baseCss = textPseudoMatch[1].trim() || "*";
      const mode = textPseudoMatch[2];
      const rawArg = textPseudoMatch[3].trim();
      const needleRe = parseRegexLiteral(rawArg);
      const needle = needleRe ? null : unquote(rawArg).replace(/\\s+/g, " ").trim().toLowerCase();
      return querySelectorAllDeep(scope, baseCss).filter((el) => {
        const rawTxt = el.innerText || el.textContent || "";
        if (needleRe) return needleRe.test(rawTxt);
        const normTxt = rawTxt.replace(/\\s+/g, " ").trim().toLowerCase();
        return mode === "text-is" ? normTxt === needle : normTxt.includes(needle);
      });
    }
    return querySelectorAllDeep(scope, rawCss);
  };

  const resolvePipeline = (rootScope, expr, preferVisiblePick = false) => {
    const steps = splitPipeline(expr);
    if (steps.length === 0) throw new Error("Empty locator");
    let current = [rootScope];
    let initialized = false;
    for (const step of steps) {
      if (step === "first" || step === "last") {
        let pool = current;
        if (preferVisiblePick && pool.length > 1) {
          const vis = pool.filter(isVisibleEl);
          if (vis.length > 0) pool = vis;
        }
        current = pool.length ? [pool[step === "first" ? 0 : pool.length - 1]] : [];
        initialized = true;
        continue;
      }
      if (/^nth=(-?\\d+)$/.test(step)) {
        const idx = Number(RegExp.$1);
        const resolved = idx < 0 ? current[current.length + idx] : current[idx];
        current = resolved ? [resolved] : [];
        initialized = true;
        continue;
      }
      if (step === "visible=true" || step === "visible=false") {
        const want = step === "visible=true";
        const base = initialized ? current : deepElements(rootScope);
        current = base.filter((el) => isVisibleEl(el) === want);
        initialized = true;
        continue;
      }
      if (step.startsWith("has-text=")) {
        const rawNeedle = step.slice(9).trim();
        const needleRe = parseRegexLiteral(rawNeedle);
        const needle = needleRe ? null : unquote(rawNeedle);
        const base = initialized ? current : deepElements(rootScope);
        current = base.filter((el) => {
          const txt = el.innerText || el.textContent || "";
          return needleRe ? needleRe.test(txt) : txt.includes(needle);
        });
        initialized = true;
        continue;
      }
      if (step.startsWith("has-not-text=")) {
        const rawNeedle = step.slice(13).trim();
        const needleRe = parseRegexLiteral(rawNeedle);
        const needle = needleRe ? null : unquote(rawNeedle);
        const base = initialized ? current : deepElements(rootScope);
        current = base.filter((el) => {
          const txt = el.innerText || el.textContent || "";
          return !(needleRe ? needleRe.test(txt) : txt.includes(needle));
        });
        initialized = true;
        continue;
      }
      if ((step.startsWith("has=(") || step.startsWith("has-not=(")) && step.endsWith(")")) {
        const negate = step.startsWith("has-not=(");
        const sub = step.slice(negate ? 9 : 5, -1);
        const base = initialized ? current : deepElements(rootScope);
        current = base.filter((el) => {
          const matched = resolvePipeline(el, sub).length > 0;
          return negate ? !matched : matched;
        });
        initialized = true;
        continue;
      }
      if (step.startsWith("and=(") && step.endsWith(")")) {
        const sub = step.slice(5, -1);
        const other = resolvePipeline(rootScope, sub);
        if (!initialized) {
          current = other;
        } else {
          const otherSet = new Set(other);
          current = current.filter((el) => otherSet.has(el));
        }
        initialized = true;
        continue;
      }
      if (step.startsWith("or=(") && step.endsWith(")")) {
        const sub = step.slice(4, -1);
        const extra = resolvePipeline(rootScope, sub);
        if (!initialized) {
          current = extra;
        } else {
          const seen = new Set(current);
          const combined = [...current];
          for (const el of extra) {
            if (!seen.has(el)) { seen.add(el); combined.push(el); }
          }
          if (combined.length > 1) {
            const order = deepElements(rootScope);
            const rank = new Map();
            for (let k = 0; k < order.length; k++) rank.set(order[k], k);
            combined.sort((a, b) => (rank.get(a) ?? 1e9) - (rank.get(b) ?? 1e9));
          }
          current = combined;
        }
        initialized = true;
        continue;
      }
      const next = [];
      const seen = new Set();
      const scopes = initialized ? current : [rootScope];
      for (const sc of scopes) {
        for (const found of querySingle(sc, step)) {
          if (!seen.has(found)) { seen.add(found); next.push(found); }
        }
      }
      current = next;
      initialized = true;
    }
    return current;
  };

  const resolveSameOriginTargetRoot = (sameOriginFrames) => {
    let doc = document;
    if (Array.isArray(sameOriginFrames) && sameOriginFrames.length > 0) {
      for (const frameSel of sameOriginFrames) {
        const matchedFrames = resolvePipeline(doc, frameSel);
        if (matchedFrames.length === 0) return { error: "Iframe did not match: " + frameSel, code: "not_found", retryable: true };
        if (matchedFrames.length > 1) return { error: "Iframe matched " + matchedFrames.length + " elements: " + frameSel, code: "multiple", retryable: false };
        const frameEl = matchedFrames[0];
        if (!frameEl.contentDocument) return { error: "Iframe is cross-origin or has no accessible document: " + frameSel, code: "invalid", retryable: false };
        doc = frameEl.contentDocument;
      }
    }
    return { root: doc };
  };
`;

export const LOCATOR_RUNTIME_VERSION = 14;

const SHARED_RUNNER_CORE = `
  const isDisabledEl = (el) => !!(el.matches?.(":disabled") || el.getAttribute?.("aria-disabled") === "true");
  const predictChurnWait = (el) => {
    const churn = globalThis.__buChurn;
    if (!churn || !churn.stamps || !el) return null;
    const now = Date.now();
    const candidates = [el.parentElement, el.parentElement?.parentElement, el.ownerDocument?.body];
    for (const anc of candidates) {
      if (!anc) continue;
      const list = churn.stamps.get(anc);
      if (!Array.isArray(list) || list.length < 2) continue;
      const recent = list.slice(-4);
      const gaps = [];
      for (let i = 1; i < recent.length; i++) gaps.push(recent[i] - recent[i - 1]);
      if (gaps.length < 1) continue;
      const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
      if (avg < 150 || avg > 2500) continue;
      if (gaps.length >= 2 && Math.max(...gaps) - Math.min(...gaps) > avg * 0.35) continue;
      const remaining = avg - (now - recent[recent.length - 1]);
      if (remaining >= -30 && remaining <= 160) {
        return { target: anc, waitMs: Math.min(240, Math.max(40, Math.round(remaining + 45))) };
      }
    }
    return null;
  };
  const cursorPt = (el) => {
    if (!el || typeof el.getBoundingClientRect !== "function") return {};
    const r = el.getBoundingClientRect();
    return r && r.width > 0 && r.height > 0
      ? { x: r.left + r.width / 2, y: r.top + r.height / 2, __cursorMove: true }
      : {};
  };
  const fail = (message, code = "error", retryable = false) => ({ error: message, code, retryable });

  const describeCandidate = (el) => {
    const tag = el.tagName.toLowerCase();
    const role = implicitRoleOf(el);
    const ariaName = accessibleNameOf(el);
    const testId = el.getAttribute?.("data-testid") || el.getAttribute?.("data-test-id") || el.getAttribute?.("data-test");
    if (testId) return "testid=" + JSON.stringify(testId);
    if (role && ariaName && ariaName.length <= 50) return "role=" + role + "[name=" + JSON.stringify(ariaName) + "]";
    if (el.id && !/^\\d|:/.test(el.id)) return "css=#" + CSS.escape(el.id);
    const txt = (el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim();
    if (txt && txt.length <= 45) return "text=" + JSON.stringify(txt);
    const nameAttr = el.getAttribute?.("name");
    return "css=" + tag + (nameAttr ? "[name=" + JSON.stringify(nameAttr) + "]" : "");
  };

  const suggestLocatorCandidates = (raw, limit = 6) => {
    const rawStr = String(raw || "");
    const leafExpr = rawStr.split(">>").filter((s) => {
      const t = s.trim();
      return t && t !== "first" && t !== "last" && !/^nth=/.test(t) && !/^visible=/.test(t);
    }).pop() || rawStr;
    const reqRoleMatch = /\\brole=([a-z]+)/i.exec(leafExpr);
    const reqRole = reqRoleMatch ? reqRoleMatch[1].toLowerCase() : null;
    const stop = new Set(["role", "name", "css", "text", "has", "exact", "true", "false", "first", "last", "nth", "visible", "button", "link", "textbox", "testid", "label", "placeholder"]);
    const words = leafExpr.toLowerCase().split(/[^\\p{L}\\p{N}]+/u).filter((w) => w.length >= 2 && !stop.has(w));
    const fallbackRoles = new Set(["button", "link", "textbox", "combobox", "menuitem", "tab"]);
    let candidates = [];
    try {
      candidates = querySelectorAllDeep(document, INTERACTIVE_SELECTOR);
    } catch (_e) {
      return [];
    }
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const scored = [];
    const seen = new Set();
    for (const el of candidates) {
      if (!isVisibleEl(el)) continue;
      const role = implicitRoleOf(el);
      const name = accessibleNameOf(el);
      const hay = (role + " " + name + " " + (el.id || "") + " " + (el.getAttribute?.("data-testid") || "") + " " + (el.getAttribute?.("name") || "")).toLowerCase();
      const rect = el.getBoundingClientRect();
      const inViewport = rect.bottom > 0 && rect.top < vh && rect.right > 0 && rect.left < vw;
      let wordScore = 0;
      for (const w of words) {
        if (hay.includes(w)) wordScore += 3;
      }
      const roleMatch = reqRole ? role === reqRole : false;
      const matchesFallback = inViewport && (roleMatch || (!reqRole && fallbackRoles.has(role)));
      if (words.length === 0 || wordScore > 0 || matchesFallback) {
        const desc = describeCandidate(el);
        if (!seen.has(desc)) {
          seen.add(desc);
          let score = wordScore;
          if (wordScore > 0) {
            if (roleMatch) score += 2;
            if (inViewport) score += 1;
          } else {
            score = roleMatch ? 1.5 : (inViewport ? 0.5 : 0.1);
          }
          scored.push({ score, desc });
        }
      }
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map((s) => s.desc);
  };

  const runLocatorAction = (raw, opts = {}, __userFn = null) => {
    const mutation = opts.mutation ?? null;
    const nextValue = opts.value ?? null;
    const selectSpec = opts.select ?? null;
    const waitState = opts.state ?? "visible";
    const sameOriginFrames = opts.sameOriginFrames ?? null;
    const crossOriginDirect = Boolean(opts.crossOriginDirect);
    const force = Boolean(opts.force);
    const preferTrustedInput = Boolean(opts.preferTrustedInput);
    const skipChurnSync = Boolean(opts.skipChurnSync);
    const attrName = opts.attrName ?? null;
    const hasEvalArg = Boolean(opts.hasEvalArg);
    const __evalArg = opts.evalArg;
    const asyncEval = Boolean(opts.asyncEval);
    const waitMs = Math.max(0, Math.round(Number(opts.inPageWaitMs) || 0));

    const runOnce = () => {
      let targetRoot = document;
      try {
        const resolvedFrame = resolveSameOriginTargetRoot(sameOriginFrames);
        if (resolvedFrame.error) return fail(resolvedFrame.error, resolvedFrame.code, resolvedFrame.retryable);
        targetRoot = resolvedFrame.root;
      } catch (error) {
        return fail("Invalid frame locator: " + error.message, "invalid", false);
      }

      const INTERACTIVE_VISIBLE_MUTATIONS = new Set([
        "point", "click", "hover", "focus", "check", "uncheck",
        "selectText", "fill", "clear", "select", "scrollTo", "scrollBy", "scrollCollect", "box",
      ]);
      const preferVisiblePick = !force && INTERACTIVE_VISIBLE_MUTATIONS.has(mutation) && !String(raw).includes("visible=false");

      let nodes;
      try {
        nodes = resolvePipeline(targetRoot, raw, preferVisiblePick);
      } catch (error) {
        return fail("Invalid locator: " + error.message, "invalid", false);
      }

      if (mutation === "count") return { count: nodes.length };
      if (mutation === "evalAll") {
        if (typeof __userFn !== "function") return fail("Missing evaluation function", "invalid", false);
        const out = hasEvalArg ? __userFn(nodes, __evalArg) : __userFn(nodes);
        if (asyncEval || (out && typeof out.then === "function")) {
          return Promise.resolve(out).then((value) => ({ count: nodes.length, value }));
        }
        return { count: nodes.length, value: out };
      }
      if (mutation === "allTextContents") {
        return { count: nodes.length, values: nodes.map((el) => el.textContent || "") };
      }
      if (mutation === "allInnerTexts") {
        return { count: nodes.length, values: nodes.map((el) => (el.innerText || "").trim()) };
      }
      if (mutation === "isVisible") {
        return { value: nodes.length > 0 && isVisibleEl(nodes[0]) };
      }
      if (mutation === "isEnabled") {
        return { value: nodes.length > 0 && !isDisabledEl(nodes[0]) };
      }
      if (mutation === "isChecked") {
        const el = nodes[0];
        const checked = el
          ? (el instanceof HTMLInputElement ? !!el.checked : el.getAttribute?.("aria-checked") === "true")
          : false;
        return { value: checked };
      }
      if (mutation === "wait") {
        if (waitState === "detached") return { count: nodes.length, satisfied: nodes.length === 0 };
        if (waitState === "attached") return { count: nodes.length, satisfied: nodes.length > 0 };
        const visibleCount = nodes.filter(isVisibleEl).length;
        if (waitState === "visible") return { count: nodes.length, visibleCount, satisfied: visibleCount > 0 };
        if (waitState === "hidden") return { count: nodes.length, visibleCount, satisfied: visibleCount === 0 };
        return fail("Unsupported wait state: " + waitState, "invalid", false);
      }

      if (preferVisiblePick && nodes.length === 0) {
        const compat = parseCompatRoleQuery(raw);
        if (compat) {
          let compatMatches = querySelectorAllDeep(targetRoot, ANY_INTERACTIVE_SELECTOR).filter((el) => {
            if (!isVisibleEl(el)) return false;
            const r = implicitRoleOf(el);
            if (!COMPAT_CLICK_ROLES.has(r) || r === compat.role) return false;
            const actual = accessibleNameOf(el);
            if (!actual) return false;
            return compat.nameRegex
              ? compat.nameRegex.test(actual)
              : (compat.exact ? actual === compat.name : actual.toLowerCase().includes(compat.name.toLowerCase()));
          });
          compatMatches = filterActiveOverlay(compatMatches);
          if (compatMatches.length === 1) {
            nodes = compatMatches;
          }
        }
      }

      if (nodes.length === 0) return fail("Locator did not match any element: " + raw, "not_found", true);
      if (nodes.length > 1 && preferVisiblePick) {
        const nonShadowInputs = nodes.filter((el) => {
          if (el.getAttribute?.("aria-hidden") === "true") return false;
          const t = el.tagName?.toLowerCase();
          if ((t === "textarea" || t === "input") && el.readOnly && el.tabIndex === -1) return false;
          return true;
        });
        if (nonShadowInputs.length > 0 && nonShadowInputs.length < nodes.length) {
          nodes = nonShadowInputs;
        }
      }
      if (nodes.length > 1 && !force && [
        "point", "click", "hover", "focus", "check", "uncheck", "selectText",
        "fill", "clear", "select", "text", "innerText", "value", "box", "scrollTo", "scrollBy", "scrollCollect",
      ].includes(mutation)) {
        const visibleNodes = nodes.filter(isVisibleEl);
        if (visibleNodes.length > 0 && visibleNodes.length < nodes.length) {
          nodes = visibleNodes;
        }
        if (nodes.length > 1 && (mutation === "point" || mutation === "click" || mutation === "hover")) {
          const inViewUnobstructed = [];
          const offscreenOk = [];
          const vw = window.innerWidth || 1280;
          const vh = window.innerHeight || 800;
          for (let i = 0; i < nodes.length; i++) {
            const candidate = nodes[i];
            const cs = window.getComputedStyle(candidate);
            if (Number.parseFloat(cs.opacity) < 0.1) continue;
            const rect = candidate.getBoundingClientRect();
            if (rect.left < -500 || rect.top < -500) continue;
            if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= vw || rect.top >= vh) {
              offscreenOk.push(candidate);
              continue;
            }
            const cx = Math.min(Math.max(rect.left + rect.width / 2, 0), Math.max(0, vw - 1));
            const cy = Math.min(Math.max(rect.top + rect.height / 2, 0), Math.max(0, vh - 1));
            const root = candidate.getRootNode();
            const doc = (typeof ShadowRoot !== "undefined" && root instanceof ShadowRoot) ? root : (candidate.ownerDocument || document);
            const hit = elementFromPointDeep(doc, cx, cy);
            if (hit && (hit === candidate || candidate.contains(hit))) {
              inViewUnobstructed.push(candidate);
            }
          }
          if (inViewUnobstructed.length > 0 && inViewUnobstructed.length < nodes.length) {
            nodes = inViewUnobstructed;
          } else if (inViewUnobstructed.length === 0 && offscreenOk.length > 0 && offscreenOk.length < nodes.length) {
            nodes = offscreenOk;
          }
        }
        if (nodes.length > 1) {
          nodes = filterActiveOverlay(nodes);
        }
        const looseQuery = extractLooseNameQuery(raw);
        const primaryLabelOf = (el) => {
          const direct = (el.getAttribute?.("aria-label") || el.getAttribute?.("placeholder") || el.getAttribute?.("name") || "").trim();
          const full = accessibleNameOf(el);
          const firstSegment = full
            .split(/\\r?\\n|\\s+\\d+\\s*\\/\\s*\\d+\\b|\\.\\s+|\\s[-–—]\\s/)[0]
            .replace(/\\s+/g, " ")
            .trim();
          return { direct, firstSegment, full: full.replace(/\\s+/g, " ").trim() };
        };
        if (nodes.length > 1 && looseQuery?.target) {
          const wantNorm = looseQuery.target.replace(/\\s+/g, " ").trim().toLowerCase();
          const exactMatches = nodes.filter((el) => {
            const nameNorm = accessibleNameOf(el).replace(/\\s+/g, " ").trim().toLowerCase();
            if (nameNorm === wantNorm) return true;
            if (looseQuery.kind === "text" || looseQuery.kind === "any") {
              const txtNorm = (el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim().toLowerCase();
              return txtNorm === wantNorm;
            }
            return false;
          });
          if (exactMatches.length === 1) {
            nodes = [exactMatches[0]];
          } else if (nodes.length > 1) {
            const primaryMatches = nodes.filter((el) => {
              const p = primaryLabelOf(el);
              return (
                p.direct.toLowerCase() === wantNorm ||
                p.firstSegment.toLowerCase() === wantNorm ||
                p.firstSegment.toLowerCase().startsWith(wantNorm)
              );
            });
            if (primaryMatches.length === 1) {
              nodes = [primaryMatches[0]];
            }
          }
        } else if (nodes.length > 1 && looseQuery?.regex) {
          const rx = looseQuery.regex;
          const primaryMatches = nodes.filter((el) => {
            const p = primaryLabelOf(el);
            return (p.direct && rx.test(p.direct)) || (p.firstSegment && rx.test(p.firstSegment));
          });
          if (primaryMatches.length === 1) {
            nodes = [primaryMatches[0]];
          }
        }
      }
      if (nodes.length > 1) {
        const previews = nodes.slice(0, 3).map((el, i) => {
          const tag = el.tagName.toLowerCase();
          const text = (el.innerText || el.getAttribute("aria-label") || el.id || "").replace(/\\s+/g, " ").trim().slice(0, 40);
          return "#" + i + " <" + tag + (el.id ? "#" + el.id : "") + ">" + (text ? ' "' + text + '"' : "");
        }).join(", ");
        return fail("Locator matched " + nodes.length + " elements; narrow it (e.g. append >> first or >> nth=0): " + raw + " [" + previews + "]", "multiple", false);
      }

      const element = nodes[0];
      if (mutation === "eval") {
        if (typeof __userFn !== "function") return fail("Missing evaluation function", "invalid", false);
        const out = hasEvalArg ? __userFn(element, __evalArg) : __userFn(element);
        if (asyncEval || (out && typeof out.then === "function")) {
          return Promise.resolve(out).then((value) => ({ count: 1, value }));
        }
        return { count: 1, value: out };
      }
      if (mutation === "attr") {
        if (!attrName) return fail("Attribute name is required", "invalid", false);
        return { count: 1, value: element.getAttribute(attrName) };
      }
      if (mutation === "inputValue") {
        if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement)) {
          return fail("Locator did not match an input, textarea, or select element: " + raw, "invalid", false);
        }
        return { count: 1, value: element.value ?? "" };
      }
      if (mutation === "text") {
        return { count: 1, text: (element.innerText || element.textContent || "").trim() };
      }
      if (mutation === "textContent") {
        return { count: 1, text: element.textContent };
      }
      if (mutation === "innerText") {
        return { count: 1, text: (element.innerText || "").trim() };
      }
      if (mutation === "focus") {
        if (!force && !isVisibleEl(element)) return fail("Locator matched a hidden element: " + raw, "not_visible", true);
        element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        element.focus();
        return { count: 1, focused: true, ...cursorPt(element) };
      }
      if (mutation === "selectText") {
        if (!force && !isVisibleEl(element)) return fail("Locator matched a hidden element: " + raw, "not_visible", true);
        element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        element.focus();
        const needle = nextValue != null && String(nextValue).length > 0 ? String(nextValue) : null;
        if (
          (typeof HTMLInputElement !== "undefined" && element instanceof HTMLInputElement) ||
          (typeof HTMLTextAreaElement !== "undefined" && element instanceof HTMLTextAreaElement)
        ) {
          const textVal = String(element.value ?? "");
          if (!needle) {
            if (typeof element.select === "function") element.select();
            else element.setSelectionRange?.(0, textVal.length);
            return { count: 1, selected: textVal, ...cursorPt(element) };
          }
          const idx = textVal.indexOf(needle);
          if (idx === -1) return fail("Text not found in element: " + needle, "not_found", true);
          element.setSelectionRange?.(idx, idx + needle.length);
          return { count: 1, selected: needle, ...cursorPt(element) };
        }
        const doc = element.ownerDocument || document;
        const win = doc.defaultView || window;
        const sel = win.getSelection?.();
        if (!sel) return fail("Selection API unavailable on element document", "invalid", false);
        const range = doc.createRange();
        if (!needle) {
          range.selectNodeContents(element);
          sel.removeAllRanges();
          sel.addRange(range);
          return { count: 1, selected: String(element.textContent ?? ""), ...cursorPt(element) };
        }
        const spans = [];
        let fullText = "";
        if (typeof doc.createTreeWalker === "function" && typeof NodeFilter !== "undefined") {
          const tw = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT);
          for (let cur = tw.nextNode(); cur; cur = tw.nextNode()) {
            const val = cur.nodeValue || "";
            spans.push({ node: cur, start: fullText.length, end: fullText.length + val.length });
            fullText += val;
          }
        }
        const idx = fullText.indexOf(needle);
        if (idx === -1) return fail("Text not found in element: " + needle, "not_found", true);
        const targetEnd = idx + needle.length;
        const startSpan = spans.find((s) => idx >= s.start && idx <= s.end && (idx < s.end || spans.indexOf(s) === spans.length - 1));
        const endSpan = spans.find((s) => targetEnd >= s.start && targetEnd <= s.end);
        if (!startSpan || !endSpan) return fail("Could not map text range for: " + needle, "not_found", true);
        range.setStart(startSpan.node, idx - startSpan.start);
        range.setEnd(endSpan.node, targetEnd - endSpan.start);
        sel.removeAllRanges();
        sel.addRange(range);
        return { count: 1, selected: needle, ...cursorPt(element) };
      }
      if (mutation === "scrollIntoView") {
        element.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
        const rect = element.getBoundingClientRect();
        return {
          count: 1,
          scrolled: true,
          box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
          ...cursorPt(element),
        };
      }
      if (mutation === "scrollTo" || mutation === "scrollBy") {
        if (!force && !isVisibleEl(element)) return fail("Locator matched a hidden element: " + raw, "not_visible", true);
        const doc = element.ownerDocument || document;
        const win = doc.defaultView || window;
        const isRoot = element === doc.documentElement || element === doc.body;
        const target = (isRoot && doc.scrollingElement) ? doc.scrollingElement : element;
        const cfg = (selectSpec && typeof selectSpec === "object") ? selectSpec : {};
        const prevTop = target ? (target.scrollTop || 0) : (win?.scrollY || 0);
        const prevLeft = target ? (target.scrollLeft || 0) : (win?.scrollX || 0);
        const nextTop = mutation === "scrollTo"
          ? (Number.isFinite(cfg.top) ? cfg.top : prevTop)
          : (Number.isFinite(cfg.deltaY) ? prevTop + cfg.deltaY : prevTop);
        const nextLeft = mutation === "scrollTo"
          ? (Number.isFinite(cfg.left) ? cfg.left : prevLeft)
          : (Number.isFinite(cfg.deltaX) ? prevLeft + cfg.deltaX : prevLeft);
        if (isRoot && typeof win?.scrollTo === "function") {
          win.scrollTo({ top: nextTop, left: nextLeft, behavior: "instant" });
        }
        if (target) {
          if (Number.isFinite(cfg.top) || Number.isFinite(cfg.deltaY)) target.scrollTop = nextTop;
          if (Number.isFinite(cfg.left) || Number.isFinite(cfg.deltaX)) target.scrollLeft = nextLeft;
        }
        const curTop = target ? (target.scrollTop || 0) : (win?.scrollY || 0);
        const curLeft = target ? (target.scrollLeft || 0) : (win?.scrollX || 0);
        if (!isRoot && (curTop !== prevTop || curLeft !== prevLeft)) {
          if (typeof Event === "function" && typeof target?.dispatchEvent === "function") {
            target.dispatchEvent(new Event("scroll", { bubbles: false }));
          }
        }
        const scrollHeight = target?.scrollHeight || 0;
        const clientHeight = target?.clientHeight || 0;
        const maxTop = Math.max(0, scrollHeight - clientHeight);
        return {
          count: 1,
          scrollTop: curTop,
          scrollLeft: curLeft,
          scrollHeight,
          clientHeight,
          maxScrollTop: maxTop,
          ratio: maxTop > 0 ? Math.min(1, curTop / maxTop) : 1,
        };
      }
      if (mutation === "scrollCollect") {
        if (!force && !isVisibleEl(element)) return fail("Locator matched a hidden element: " + raw, "not_visible", true);
        const cfg = (selectSpec && typeof selectSpec === "object") ? selectSpec : {};
        const stepRatio = Math.min(1, Math.max(0.1, Number.isFinite(cfg.stepRatio) ? cfg.stepRatio : 0.85));
        const maxSteps = Math.min(2000, Math.max(1, Number.isFinite(cfg.maxSteps) ? Math.floor(cfg.maxSteps) : 400));
        const maxLines = Math.min(50000, Math.max(10, Number.isFinite(cfg.maxLines) ? Math.floor(cfg.maxLines) : 20000));
        const waitMs = Math.min(200, Math.max(0, Number.isFinite(cfg.waitMs) ? cfg.waitMs : 4));
        const itemSelector = typeof cfg.itemSelector === "string" && cfg.itemSelector.trim() ? cfg.itemSelector.trim() : "";
        return (async () => {
          const seen = new Set();
          const lines = [];
          const norm = (s) => String(s || "").replace(/\\s+/g, " ").trim();
          const collect = () => {
            if (lines.length >= maxLines) return;
            let picked = [];
            if (itemSelector) {
              picked = Array.from(element.querySelectorAll(itemSelector));
            } else {
              const sem = Array.from(element.querySelectorAll('[role="row"], tr, li'));
              if (sem.length >= 2) {
                picked = sem;
              } else {
                let c = element;
                while (c.children?.length === 1) c = c.children[0];
                if (c.children?.length >= 2) picked = Array.from(c.children);
              }
            }
            if (picked.length > 0) {
              for (let i = 0; i < picked.length && lines.length < maxLines; i++) {
                const t = norm(picked[i].innerText ?? picked[i].textContent);
                if (t && !seen.has(t)) {
                  seen.add(t);
                  lines.push(t);
                }
              }
            } else {
              const rawLines = String(element.innerText ?? element.textContent ?? "").split(/\\r?\\n/);
              for (let i = 0; i < rawLines.length && lines.length < maxLines; i++) {
                const t = rawLines[i].trim();
                if (t && !seen.has(t)) {
                  seen.add(t);
                  lines.push(t);
                }
              }
            }
          };
          const emitScroll = () => {
            if (typeof Event === "function" && typeof element.dispatchEvent === "function") {
              element.dispatchEvent(new Event("scroll", { bubbles: false }));
            }
          };
          const tick = () => (waitMs > 0 ? new Promise((r) => setTimeout(r, waitMs)) : Promise.resolve());
          element.scrollTop = 0;
          emitScroll();
          await tick();
          collect();
          let steps = 0;
          while (steps < maxSteps && lines.length < maxLines) {
            const ch = element.clientHeight || 0;
            const maxTop = Math.max(0, (element.scrollHeight || 0) - ch);
            const curTop = element.scrollTop || 0;
            if (maxTop <= 0 || curTop >= maxTop - 1) break;
            const step = Math.max(40, Math.floor(ch * stepRatio));
            const nextTop = Math.min(maxTop, curTop + step);
            if (nextTop <= curTop) break;
            element.scrollTop = nextTop;
            emitScroll();
            await tick();
            collect();
            steps += 1;
          }
          return {
            count: 1,
            steps,
            totalLines: lines.length,
            lines,
            scrollHeight: element.scrollHeight || 0,
            clientHeight: element.clientHeight || 0,
          };
        })();
      }
      if (mutation === "check" || mutation === "uncheck") {
        if (!force && !isVisibleEl(element)) return fail("Locator matched a hidden element: " + raw, "not_visible", true);
        if (!force && isDisabledEl(element)) return fail("Element is disabled: " + raw, "disabled", true);
        const want = mutation === "check";
        const isChecked = element instanceof HTMLInputElement
          ? !!element.checked
          : element.getAttribute("aria-checked") === "true";
        if (isChecked === want) {
          return { count: 1, changed: false, checked: isChecked, ...cursorPt(element) };
        }
        if (crossOriginDirect) {
          element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
          element.click();
          return { count: 1, changed: true, clicked: true, checked: want, ...cursorPt(element) };
        }
      }
      if (mutation === "click") {
        if (!force && !isVisibleEl(element)) return fail("Locator matched a hidden element: " + raw, "not_visible", true);
        if (!force && isDisabledEl(element)) return fail("Element is disabled: " + raw, "disabled", true);
        element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        element.click();
        return { count: 1, clicked: true, ...cursorPt(element) };
      }
      if (mutation === "hover") {
        if (!force && !isVisibleEl(element)) return fail("Locator matched a hidden element: " + raw, "not_visible", true);
        element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        const rect = element.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return fail("Locator matched an element with no visible box: " + raw, "not_visible", true);
        return { count: 1, hovered: true, x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, __cursorMove: true };
      }
      if (mutation === "box") {
        if (!force && !isVisibleEl(element)) return fail("Locator matched a hidden element: " + raw, "not_visible", true);
        element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        const rect = element.getBoundingClientRect();
        if (!rect || rect.width <= 0 || rect.height <= 0) {
          return fail("Locator matched an element with no visible box: " + raw, "not_visible", true);
        }
        let offsetX = 0;
        let offsetY = 0;
        let fWin = element.ownerDocument?.defaultView || window;
        while (fWin && fWin !== window) {
          const frameEl = fWin.frameElement;
          if (!frameEl) break;
          const fr = frameEl.getBoundingClientRect();
          offsetX += fr.left + (frameEl.clientLeft || 0);
          offsetY += fr.top + (frameEl.clientTop || 0);
          fWin = fWin.parent;
        }
        return {
          count: 1,
          box: {
            x: offsetX + rect.left + (window.scrollX || 0),
            y: offsetY + rect.top + (window.scrollY || 0),
            width: rect.width,
            height: rect.height,
          },
          ...cursorPt(element),
        };
      }
      if (mutation === "fill" || mutation === "clear") {
        if (!force && !isVisibleEl(element)) return fail("Locator matched a hidden element: " + raw, "not_visible", true);
        if (!force && isDisabledEl(element)) return fail("Element is disabled: " + raw, "disabled", true);
        if ((element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) && element.readOnly) {
          return fail("Element is read-only: " + raw, "readonly", false);
        }
        element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        const assigned = mutation === "clear" ? "" : String(nextValue ?? "");
        const inputType = mutation === "clear" ? "deleteContentBackward" : "insertText";
        const rich = tryFillRichEditor(element, assigned, inputType);
        const donePayload = () => ({ count: 1, ...(mutation === "clear" ? { cleared: true } : { filled: true }), ...cursorPt(element) });
        if (rich && typeof rich.then === "function") return rich.then(donePayload);
        if (rich) return donePayload();
        element.focus();
        if (mutation === "fill" && preferTrustedInput) {
          const tag = element.tagName;
          const inpType = tag === "INPUT" ? (element.getAttribute("type") || "text").toLowerCase() : "";
          const isPlainTextInput =
            tag === "TEXTAREA" ||
            (tag === "INPUT" && ["text", "search", "url", "tel", "password", "email", "number"].includes(inpType));
          if (isPlainTextInput) {
            const prevVal = String(element.value ?? "");
            let selectedAll = false;
            try {
              if (typeof element.select === "function") {
                element.select();
                selectedAll = true;
              } else if (typeof element.setSelectionRange === "function") {
                element.setSelectionRange(0, prevVal.length);
                selectedAll = true;
              }
            } catch (_e) {}
            if (selectedAll || prevVal.length === 0) {
              return {
                count: 1,
                filled: true,
                needsTrustedInsert: true,
                hadValue: prevVal.length > 0,
                ...cursorPt(element),
              };
            }
          }
        }
        const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value");
        if (descriptor?.set) descriptor.set.call(element, assigned); else element.value = assigned;
        element.dispatchEvent(typeof InputEvent === "function"
          ? new InputEvent("input", { bubbles: true, composed: true, data: assigned, inputType })
          : new Event("input", { bubbles: true, composed: true }));
        element.dispatchEvent(new Event("change", { bubbles: true }));
        const actualVal = (typeof HTMLInputElement !== "undefined" && element instanceof HTMLInputElement) ||
          (typeof HTMLTextAreaElement !== "undefined" && element instanceof HTMLTextAreaElement)
          ? String(element.value ?? "")
          : String(element.textContent ?? "");
        return { count: 1, ...(mutation === "clear" ? { cleared: true } : { filled: true }), value: actualVal, ...cursorPt(element) };
      }
      if (mutation === "select") {
        if (!(element instanceof HTMLSelectElement)) return fail("Locator did not match a <select> element: " + raw, "invalid", false);
        if (!force && element.disabled) return fail("Select element is disabled: " + raw, "disabled", true);
        const wanted = Array.isArray(selectSpec) ? selectSpec : [selectSpec];
        const options = Array.from(element.options);
        const selected = [];
        for (const spec of wanted) {
          let opt = null;
          if (typeof spec === "string") {
            opt = options.find((o) => o.value === spec) || options.find((o) => o.label === spec || o.text.trim() === spec);
          } else if (spec && typeof spec === "object") {
            if (spec.index !== undefined) opt = options[spec.index];
            else if (spec.value !== undefined) opt = options.find((o) => o.value === spec.value);
            else if (spec.label !== undefined) opt = options.find((o) => o.label === spec.label || o.text.trim() === spec.label);
          }
          if (!opt) return fail("Select option not found: " + JSON.stringify(spec), "not_found", true);
          if (opt.disabled) return fail("Select option is disabled: " + opt.text, "disabled", true);
          selected.push(opt);
        }
        if (!element.multiple) {
          for (const o of options) o.selected = o === selected[0];
        } else {
          for (const o of options) o.selected = selected.includes(o);
        }
        element.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
        element.dispatchEvent(new Event("change", { bubbles: true }));
        return { count: 1, selected: selected.map((o) => o.value), ...cursorPt(element) };
      }

      let hitTargetEl = element;
      const isCheckableInput = typeof HTMLInputElement !== "undefined" &&
        element instanceof HTMLInputElement &&
        (element.type === "radio" || element.type === "checkbox");
      if (isCheckableInput) {
        const curRect = element.getBoundingClientRect();
        if (!isVisibleEl(element) || curRect.width <= 0 || curRect.height <= 0) {
          const lblCandidates = [];
          if (element.labels) lblCandidates.push(...Array.from(element.labels));
          const closestLbl = element.closest?.("label");
          if (closestLbl && !lblCandidates.includes(closestLbl)) lblCandidates.push(closestLbl);
          if (element.id) {
            try {
              const byFor = (element.ownerDocument || document).querySelector('label[for="' + CSS.escape(element.id) + '"]');
              if (byFor && !lblCandidates.includes(byFor)) lblCandidates.push(byFor);
            } catch (_e) {}
          }
          const visLabel = lblCandidates.find((lbl) => {
            if (!isVisibleEl(lbl)) return false;
            const lr = lbl.getBoundingClientRect();
            return lr.width > 0 && lr.height > 0;
          }) || null;
          if (visLabel) hitTargetEl = visLabel;
        }
      }
      if (!force && !isVisibleEl(hitTargetEl)) return fail("Locator matched a hidden element: " + raw, "not_visible", true);
      if (!force && isDisabledEl(element)) return fail("Element is disabled: " + raw, "disabled", true);
      hitTargetEl.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      const rect = hitTargetEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        if (force && (mutation === "point" || mutation === "click" || mutation === "check" || mutation === "uncheck")) {
          if (mutation === "check" || mutation === "uncheck") {
            const want = mutation === "check";
            if (isCheckableInput && Boolean(element.checked) !== want) {
              element.click();
              if (Boolean(element.checked) !== want) {
                element.checked = want;
                element.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
                element.dispatchEvent(new Event("change", { bubbles: true }));
              }
            }
            return {
              count: 1,
              domClicked: true,
              changed: true,
              checked: want,
              visibilityState: document.visibilityState,
            };
          }
          if (typeof element.click === "function") element.click();
          return { count: 1, domClicked: true, visibilityState: document.visibilityState };
        }
        return fail("Locator matched an element with no visible box: " + raw, "not_visible", true);
      }

      const doc = hitTargetEl.ownerDocument || document;
      const win = doc.defaultView || window;
      const vv = win.visualViewport;
      const ox = vv?.offsetLeft ?? 0;
      const oy = vv?.offsetTop ?? 0;
      const vw = vv?.width ?? win.innerWidth;
      const vh = vv?.height ?? win.innerHeight;
      const vLeft = Math.max(rect.left, ox);
      const vRight = Math.min(rect.right, ox + vw);
      const vTop = Math.max(rect.top, oy);
      const vBottom = Math.min(rect.bottom, oy + vh);
      if (!force && (vRight <= vLeft || vBottom <= vTop)) {
        return fail("Locator element is outside the viewport: " + raw, "not_visible", true);
      }

      const boxLeft = vRight > vLeft ? vLeft : rect.left;
      const boxRight = vRight > vLeft ? vRight : rect.right;
      const boxTop = vBottom > vTop ? vTop : rect.top;
      const boxBottom = vBottom > vTop ? vBottom : rect.bottom;
      const cx = (boxLeft + boxRight) / 2;
      const cy = (boxTop + boxBottom) / 2;
      const dx = Math.max(1, (boxRight - boxLeft) * 0.25);
      const dy = Math.max(1, (boxBottom - boxTop) * 0.25);

      const control =
        (typeof HTMLInputElement !== "undefined" && element instanceof HTMLInputElement) ||
        (typeof HTMLButtonElement !== "undefined" && element instanceof HTMLButtonElement) ||
        (typeof HTMLSelectElement !== "undefined" && element instanceof HTMLSelectElement) ||
        (typeof HTMLTextAreaElement !== "undefined" && element instanceof HTMLTextAreaElement)
          ? element
          : null;
      const accepted = new Set([element, hitTargetEl, ...(control?.labels ? Array.from(control.labels) : [])]);
      const rootInteractive = hitTargetEl.closest?.('a,button,input,select,textarea,summary,[role="button"],[role="link"],[role="checkbox"],[role="radio"],[role="switch"],[role="menuitem"],[role="tab"],[role="option"]');
      if (rootInteractive) accepted.add(rootInteractive);
      const isEditableTarget = Boolean(
        element.isContentEditable ||
        element.getAttribute?.("contenteditable") === "true" ||
        element.getAttribute?.("role") === "textbox" ||
        element.tagName?.toLowerCase() === "input" ||
        element.tagName?.toLowerCase() === "textarea"
      );
      const isPlaceholderOverlayForEditable = (node) => {
        if (!isEditableTarget || !node || node.nodeType !== 1) return false;
        const tag = node.tagName?.toLowerCase() || "";
        if (!["span", "div", "p", "label"].includes(tag)) return false;
        const role = (node.getAttribute?.("role") || "").toLowerCase();
        if (role && !["presentation", "none", "generic"].includes(role)) return false;
        if (node.closest?.('button,a,[role="button"],[role="link"],[role="dialog"],[role="alertdialog"],[role="menu"]')) return false;
        const cs = win.getComputedStyle?.(node);
        if (cs && cs.pointerEvents === "none") return true;
        const hr = node.getBoundingClientRect();
        const withinBox = hr.width > 0 && hr.height > 0 &&
          hr.left >= rect.left - 8 && hr.right <= rect.right + 8 &&
          hr.top >= rect.top - 8 && hr.bottom <= rect.bottom + 8;
        if (!withinBox) return false;
        let p = node.parentElement;
        for (let d = 0; p && d < 5; d++, p = p.parentElement) {
          if (p.contains(element)) return true;
        }
        return false;
      };
      const matchesTarget = (node) => {
        for (let cur = node; cur; cur = cur.parentNode || cur.host) {
          if (accepted.has(cur)) return true;
          if (cur.assignedSlot && accepted.has(cur.assignedSlot)) return true;
        }
        return isPlaceholderOverlayForEditable(node);
      };

      const points = [
        { x: cx, y: cy },
        { x: boxLeft + dx, y: boxTop + dy },
        { x: boxRight - dx, y: boxTop + dy },
        { x: boxLeft + dx, y: boxBottom - dy },
        { x: boxRight - dx, y: boxBottom - dy },
      ];
      let chosen = null;
      let firstHitEl = null;
      for (const pt of points) {
        const hit = elementFromPointDeep(doc, pt.x, pt.y);
        if (firstHitEl === null) firstHitEl = hit ?? null;
        if (hit && matchesTarget(hit)) {
          chosen = pt;
          break;
        }
      }
      const firstHitTag = firstHitEl?.tagName?.toLowerCase() ?? null;
      if (!force && !chosen && firstHitEl) {
        let isTransientToast = false;
        let isStickyHeader = false;
        const win = element.ownerDocument?.defaultView || window;
        for (let cur = firstHitEl, depth = 0; cur && cur.nodeType === 1 && depth < 6; cur = cur.parentNode || cur.host, depth++) {
          const r = cur.getAttribute?.("role") || "";
          const cls = typeof cur.className === "string" ? cur.className : "";
          const tag = cur.tagName?.toLowerCase() || "";
          if (
            r === "alert" || r === "status" || cur.hasAttribute?.("aria-live") ||
            cls.includes("MuiSnackbar") || cls.includes("Toastify")
          ) {
            isTransientToast = true;
            break;
          }
          if (tag === "header" || tag === "nav" || r === "banner") {
            const st = win.getComputedStyle?.(cur);
            if (st && (st.position === "fixed" || st.position === "sticky")) {
              isStickyHeader = true;
              break;
            }
          }
        }
        if (isTransientToast || isStickyHeader) {
          if (typeof element.scrollIntoView === "function") {
            try { element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" }); } catch (_e) {}
          }
          const r2 = element.getBoundingClientRect();
          const bL = Math.max(0, r2.left), bT = Math.max(0, r2.top), bR = Math.min(vw, r2.right), bB = Math.min(vh, r2.bottom);
          if (bR > bL && bB > bT) {
            const dx2 = Math.max(1, (bR - bL) * 0.25), dy2 = Math.max(1, (bB - bT) * 0.25);
            const pts2 = [
              { x: (bL + bR) / 2, y: (bT + bB) / 2 },
              { x: bL + dx2, y: bT + dy2 },
              { x: bR - dx2, y: bT + dy2 },
              { x: bL + dx2, y: bB - dy2 },
              { x: bR - dx2, y: bB - dy2 },
            ];
            if (isTransientToast) {
              pts2.push(
                { x: Math.min(bR - 1, bL + 3), y: (bT + bB) / 2 },
                { x: Math.max(bL + 1, bR - 3), y: (bT + bB) / 2 },
                { x: (bL + bR) / 2, y: Math.min(bB - 1, bT + 3) },
                { x: (bL + bR) / 2, y: Math.max(bT + 1, bB - 3) },
              );
            }
            firstHitEl = null;
            for (const pt of pts2) {
              const hit2 = elementFromPointDeep(doc, pt.x, pt.y);
              if (firstHitEl === null) firstHitEl = hit2 ?? null;
              if (hit2 && matchesTarget(hit2)) {
                chosen = pt;
                break;
              }
            }
          }
        }
      }
      if (!force && !chosen) {
        const hitTag = firstHitEl?.tagName?.toLowerCase() ?? firstHitTag ?? "unknown";
        const hitId = firstHitEl?.id ? "#" + firstHitEl.id : "";
        const hitCls = typeof firstHitEl?.className === "string" && firstHitEl.className.trim()
          ? "." + firstHitEl.className.trim().split(/\\s+/).slice(0, 2).join(".")
          : "";
        const hitRole = firstHitEl?.getAttribute?.("role") ? "[role=" + firstHitEl.getAttribute("role") + "]" : "";
        const inModal = Boolean(firstHitEl?.closest?.('[role="dialog"],[role="alertdialog"],[role="menu"],.MuiPickersCalendarHeader-root,.MuiPopover-root,.MuiModal-root'));
        const hint = inModal ? " (dismiss covering overlay via Escape or close control)" : "";
        return fail("Locator element is covered by <" + hitTag + hitId + hitCls + hitRole + ">: " + raw + hint, "covered", true);
      }

      if (mutation === "point" && !skipChurnSync) {
        const churn = predictChurnWait(element);
        if (churn) {
          return new Promise((resolve) => {
            let settled = false;
            const done = () => {
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              globalThis.__buChurn?.listeners?.delete(onMut);
              Promise.resolve().then(() => {
                resolve(runLocatorAction(raw, { ...opts, inPageWaitMs: 0, skipChurnSync: true }, __userFn));
              });
            };
            const onMut = (target) => { if (target === churn.target) done(); };
            globalThis.__buChurn?.listeners?.add(onMut);
            const timer = setTimeout(done, churn.waitMs);
          });
        }
      }
      const pt = chosen || { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      const sameOriginRect = Array.isArray(sameOriginFrames) && sameOriginFrames.length > 0;
      let offsetX = 0;
      let offsetY = 0;
      if (sameOriginRect) {
        let fWin = element.ownerDocument.defaultView;
        while (fWin && fWin !== window) {
          const frameEl = fWin.frameElement;
          if (!frameEl) break;
          const fr = frameEl.getBoundingClientRect();
          offsetX += fr.left + frameEl.clientLeft;
          offsetY += fr.top + frameEl.clientTop;
          fWin = fWin.parent;
        }
      }
      return {
        count: 1,
        x: offsetX + pt.x,
        y: offsetY + pt.y,
        width: rect.width,
        height: rect.height,
        hitTag: firstHitTag,
        visibilityState: document.visibilityState,
        ...(mutation === "check" || mutation === "uncheck"
          ? { changed: true, checked: mutation === "check" }
          : {}),
      };
    };

    if (waitMs <= 0) return runOnce();

    const isDone = (res) => mutation === "wait"
      ? Boolean(res?.satisfied || (res?.error && !res.retryable))
      : Boolean(res && (!res.error || !res.retryable));

    return (async () => {
      const initial = await runOnce();
      if (isDone(initial) || typeof MutationObserver !== "function") return initial;
      return await new Promise((resolve) => {
        let done = false;
        let polling = false;
        const observers = [];
        const finish = (res) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          clearInterval(interval);
          for (const obs of observers) {
            try { obs.disconnect(); } catch (_e) {}
          }
          resolve(res);
        };
        const check = async () => {
          if (done || polling) return;
          polling = true;
          try {
            const next = await runOnce();
            if (isDone(next)) { finish(next); return; }
            observeFrameRoot();
          } catch (error) {
            finish(fail(error?.message || "Locator evaluation failed", "error", false));
          } finally {
            polling = false;
          }
        };
        const observeTarget = (root) => {
          const target = root?.documentElement || root?.body || root;
          if (!target || typeof target !== "object" || observers.some((o) => o.__target === target)) return;
          try {
            const obs = new MutationObserver(() => { void check(); });
            obs.__target = target;
            obs.observe(target, { childList: true, subtree: true, attributes: true, characterData: true });
            observers.push(obs);
          } catch (_e) {}
        };
        const observeFrameRoot = () => {
          observeTarget(document);
          if (Array.isArray(sameOriginFrames) && sameOriginFrames.length > 0) {
            try {
              const rf = resolveSameOriginTargetRoot(sameOriginFrames);
              if (rf?.root && rf.root !== document) observeTarget(rf.root);
            } catch (_e) {}
          }
        };
        observeFrameRoot();
        const interval = setInterval(() => { void check(); }, 100);
        const timer = setTimeout(() => {
          void (async () => {
            try { finish(await runOnce()); }
            catch (error) { finish(fail(error?.message || "Locator evaluation failed", "error", false)); }
          })();
        }, waitMs);
      });
    })();
  };
`;

/**
 * Install or verify the persistent in-page locator runtime (`globalThis.__buRt`).
 * @returns {string}
 */
/** @type {string | null} */
let cachedLocatorRuntimeInstallExpr = null;

export function locatorRuntimeInstallExpression() {
  if (cachedLocatorRuntimeInstallExpr !== null) return cachedLocatorRuntimeInstallExpr;
  cachedLocatorRuntimeInstallExpr = `(() => {
    if (globalThis.__buRt && globalThis.__buRt.v === ${LOCATOR_RUNTIME_VERSION}) {
      return { installed: true, v: ${LOCATOR_RUNTIME_VERSION} };
    }
    ${SHARED_DOM_HELPERS}
    ${SHARED_LOCATOR_RESOLVER}
    ${SHARED_RUNNER_CORE}
    if (typeof MutationObserver === "function" && typeof WeakMap === "function") {
      try { globalThis.__buChurn?.obs?.disconnect?.(); } catch (_e) {}
      const rootTarget = document.documentElement || document.body || document;
      if (rootTarget && typeof rootTarget === "object") {
        const stamps = new WeakMap();
        const listeners = new Set();
        const obs = new MutationObserver((records) => {
          const now = Date.now();
          const touched = new Set();
          for (let i = 0; i < records.length; i++) {
            const m = records[i];
            if (m.type === "childList" && m.target && (m.removedNodes?.length > 0 || m.addedNodes?.length > 0)) {
              touched.add(m.target);
            }
          }
          for (const t of touched) {
            const arr = stamps.get(t) || [];
            if (arr.length === 0 || now - arr[arr.length - 1] >= 40) {
              arr.push(now);
              if (arr.length > 5) arr.shift();
              stamps.set(t, arr);
            }
            for (const fn of [...listeners]) {
              try { fn(t); } catch (_e) {}
            }
          }
        });
        try {
          obs.observe(rootTarget, { childList: true, subtree: true });
          Object.defineProperty(globalThis, "__buChurn", {
            value: { stamps, listeners, obs },
            configurable: true,
            writable: true,
          });
        } catch (_e) {}
      }
    }
    Object.defineProperty(globalThis, "__buRt", {
      value: {
        v: ${LOCATOR_RUNTIME_VERSION},
        run: runLocatorAction,
        suggestCandidates: suggestLocatorCandidates,
      },
      configurable: true,
      writable: true,
    });
    return { installed: true, v: ${LOCATOR_RUNTIME_VERSION} };
  })()`;
  return cachedLocatorRuntimeInstallExpr;
}

/**
 * Build a minimal (~250 byte) expression invoking the already-installed `globalThis.__buRt`.
 * @param {string} selector
 * @param {{mutation?:string|null, value?:string|null, select?:unknown, state?:string, sameOriginFrames?:string[], evalFn?:string|null, evalArg?:unknown, hasEvalArg?:boolean, asyncEval?:boolean, attrName?:string|null, force?:boolean, crossOriginDirect?:boolean, inPageWaitMs?:number}} [options]
 * @returns {string}
 */
export function locatorInvokeExpression(selector, options = {}) {
  const waitMs = Math.max(0, Math.round(Number(options.inPageWaitMs) || 0));
  const isAsync = Boolean(options.asyncEval || waitMs > 0 || options.mutation === "fill" || options.mutation === "clear");
  const compactOpts = {};
  if (options.mutation != null) compactOpts.mutation = options.mutation;
  if (options.value != null) compactOpts.value = options.value;
  if (options.select != null) compactOpts.select = options.select;
  if (options.state && options.state !== "visible") compactOpts.state = options.state;
  if (Array.isArray(options.sameOriginFrames) && options.sameOriginFrames.length > 0) compactOpts.sameOriginFrames = options.sameOriginFrames;
  if (options.crossOriginDirect) compactOpts.crossOriginDirect = true;
  if (options.force) compactOpts.force = true;
  if (options.preferTrustedInput) compactOpts.preferTrustedInput = true;
  if (options.attrName != null) compactOpts.attrName = options.attrName;
  if (options.hasEvalArg) {
    compactOpts.hasEvalArg = true;
    compactOpts.evalArg = options.evalArg ?? null;
  }
  if (options.asyncEval) compactOpts.asyncEval = true;
  if (waitMs > 0) compactOpts.inPageWaitMs = waitMs;

  const args = [JSON.stringify(selector), JSON.stringify(compactOpts)];
  if (options.evalFn) args.push(`(${options.evalFn})`);
  const call = `globalThis.__buRt.run(${args.join(",")})`;
  return isAsync
    ? `(async()=>globalThis.__buRt?.v===${LOCATOR_RUNTIME_VERSION}?await ${call}:{__buRtMissing:true})()`
    : `(()=>globalThis.__buRt?.v===${LOCATOR_RUNTIME_VERSION}?${call}:{__buRtMissing:true})()`;
}

/**
 * Build a standalone Playwright-style locator & action expression executed via Runtime.evaluate.
 * Kept self-contained as fallback for stateless evaluators and direct test callers.
 * @param {string} selector
 * @param {{mutation?:string|null, value?:string|null, select?:unknown, state?:string, sameOriginFrames?:string[], evalFn?:string|null, evalArg?:unknown, hasEvalArg?:boolean, asyncEval?:boolean, attrName?:string|null, force?:boolean, crossOriginDirect?:boolean, inPageWaitMs?:number}} [options]
 * @returns {string}
 */
export function locatorExpression(selector, options = {}) {
  const embeddedEvalFn = options.evalFn ? `(${options.evalFn})` : "null";
  const waitMs = Math.max(0, Math.round(Number(options.inPageWaitMs) || 0));
  const isAsync = Boolean(options.asyncEval || waitMs > 0 || options.mutation === "fill" || options.mutation === "clear");
  const wrapperStart = isAsync ? "(async () => {" : "(() => {";
  const evalAwait = isAsync ? "await " : "";
  const optsExpr = JSON.stringify({
    mutation: options.mutation ?? null,
    value: options.value ?? null,
    select: options.select ?? null,
    state: options.state ?? "visible",
    sameOriginFrames: options.sameOriginFrames ?? null,
    crossOriginDirect: Boolean(options.crossOriginDirect),
    force: Boolean(options.force),
    preferTrustedInput: Boolean(options.preferTrustedInput),
    attrName: options.attrName ?? null,
    hasEvalArg: Boolean(options.hasEvalArg),
    evalArg: options.hasEvalArg ? (options.evalArg ?? null) : undefined,
    asyncEval: Boolean(options.asyncEval),
    inPageWaitMs: waitMs,
  });
  return `${wrapperStart}
    const mutation = ${JSON.stringify(options.mutation ?? null)};
    ${SHARED_DOM_HELPERS}
    ${SHARED_LOCATOR_RESOLVER}
    ${SHARED_RUNNER_CORE}
    return ${evalAwait}runLocatorAction(${JSON.stringify(selector)}, ${optsExpr}, ${embeddedEvalFn});
  })()`;
}

/**
 * Build an in-page MutationObserver expression that waits for visible text without polling IPC.
 * @param {string} text
 * @param {{timeoutMs?:number}} [options]
 * @returns {string}
 */
export function waitForTextExpression(text, { timeoutMs = 1_000 } = {}) {
  const waitMs = Math.max(0, Math.round(Number(timeoutMs) || 0));
  return `(async () => {
    const needle = ${JSON.stringify(String(text))};
    const readText = () => (document.body ? document.body.innerText : "");
    if (readText().includes(needle)) return { matched: true };
    const waitMs = ${waitMs};
    if (waitMs <= 0 || typeof MutationObserver !== "function") return { matched: false };
    return await new Promise((resolve) => {
      let done = false;
      let obs = null;
      const finish = (matched) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        clearInterval(interval);
        if (obs) {
          try { obs.disconnect(); } catch (_e) {}
        }
        resolve({ matched });
      };
      const check = () => {
        if (done) return;
        if (readText().includes(needle)) finish(true);
      };
      const target = document.documentElement || document.body || document;
      if (target) {
        try {
          obs = new MutationObserver(check);
          obs.observe(target, { childList: true, subtree: true, characterData: true });
        } catch (_e) {
          obs = null;
        }
      }
      const interval = setInterval(check, 100);
      const timer = setTimeout(() => finish(readText().includes(needle)), waitMs);
    });
  })()`;
}

/**
 * Build a Runtime.evaluate expression (`returnByValue: false`) that resolves a single DOM node
 * across Shadow DOM and same-origin iframes (for `DOM.describeNode` -> `DOM.setFileInputFiles`).
 * @param {string} selector
 * @param {{sameOriginFrames?:string[]}} [options]
 * @returns {string}
 */
export function locatorResolveNodeExpression(selector, { sameOriginFrames = null } = {}) {
  return `(() => {
    const raw = ${JSON.stringify(selector)};
    const sameOriginFrames = ${JSON.stringify(sameOriginFrames)};
    ${SHARED_DOM_HELPERS}
    ${SHARED_LOCATOR_RESOLVER}
    const resolvedFrame = resolveSameOriginTargetRoot(sameOriginFrames);
    if (resolvedFrame.error) throw new Error(resolvedFrame.error);
    let nodes = resolvePipeline(resolvedFrame.root, raw);
    if (nodes.length === 0) throw new Error("Locator did not match any element: " + raw);
    if (nodes.length > 1 && !String(raw).includes("visible=false")) {
      const visibleNodes = nodes.filter(isVisibleEl);
      if (visibleNodes.length > 0 && visibleNodes.length < nodes.length) {
        nodes = visibleNodes;
      }
      if (nodes.length > 1) {
        nodes = filterActiveOverlay(nodes);
      }
    }
    if (nodes.length > 1) throw new Error("Locator matched " + nodes.length + " elements: " + raw);
    return nodes[0];
  })()`;
}

/**
 * Resolve a chain of frame selectors across nested open Shadow DOM roots up to the first
 * cross-origin boundary (or final frame) and return cumulative top-level viewport offsets.
 * @param {string[]} selectors
 * @returns {string}
 */
export function frameOffsetExpression(selectors) {
  return `(() => {
    const selectors = ${JSON.stringify(Array.isArray(selectors) ? selectors : [])};
    ${SHARED_DOM_HELPERS}
    ${SHARED_LOCATOR_RESOLVER}
    let doc = document;
    let offsetX = 0;
    let offsetY = 0;
    for (let i = 0; i < selectors.length; i++) {
      const matched = resolvePipeline(doc, selectors[i]);
      if (matched.length === 0) return { ok: false, error: "Iframe did not match: " + selectors[i] };
      if (matched.length > 1) return { ok: false, error: "Iframe matched multiple elements: " + selectors[i] };
      const frameEl = matched[0];
      if (i === 0 && typeof frameEl.scrollIntoView === "function") {
        frameEl.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      }
      const rect = frameEl.getBoundingClientRect();
      offsetX += rect.left + (frameEl.clientLeft || 0);
      offsetY += rect.top + (frameEl.clientTop || 0);
      if (frameEl.contentDocument && i + 1 < selectors.length) {
        doc = frameEl.contentDocument;
      } else {
        break;
      }
    }
    return {
      ok: true,
      x: offsetX,
      y: offsetY,
      scrollX: window.scrollX || 0,
      scrollY: window.scrollY || 0,
    };
  })()`;
}

/**
 * Function declaration for Runtime.callFunctionOn to perform Shadow-DOM-aware
 * hit-testing and viewport-clamped coordinate calculation on a resolved DOM node.
 * @returns {string}
 */
export function hitTestFunctionDeclaration() {
  return `function (allowScroll) {
    const canScroll = allowScroll !== false;
    const el = this instanceof Element ? this : this.parentElement;
    if (!el || !el.isConnected) return { unpositioned: true, hitsTarget: false, hitTag: "detached", reason: "detached" };
    const win = el.ownerDocument?.defaultView || window;
    const style = typeof win.getComputedStyle === "function" ? win.getComputedStyle(el) : null;
    const isCustomControl = el.tagName === "INPUT" && ["checkbox", "radio", "file"].includes((el.getAttribute?.("type") || "").toLowerCase());
    const opacity = parseFloat(style?.opacity ?? "1");
    if (style && (style.display === "none" || style.visibility === "hidden" || (Number.isFinite(opacity) && opacity < 0.05 && !isCustomControl))) {
      return { hitsTarget: false, hitTag: "hidden", reason: "hidden" };
    }
    let rect = el.getClientRects?.()[0] || el.getBoundingClientRect();
    if (typeof Text !== "undefined" && this instanceof Text) {
      const range = document.createRange();
      range.selectNode(this);
      rect = range.getClientRects()[0] || range.getBoundingClientRect();
    }
    if (!rect || rect.width <= 0 || rect.height <= 0) return { unpositioned: true, hitsTarget: false, hitTag: "zero-box", reason: "zero-box" };
    if (!isCustomControl && (rect.right <= -2000 || rect.left >= 10000 || rect.bottom <= -2000 || rect.top >= 50000)) {
      return { offscreen: true, hitsTarget: false, hitTag: "offscreen", reason: "offscreen", width: rect.width, height: rect.height };
    }
    if (style?.position === "fixed" && !isCustomControl) {
      const fvw = win.innerWidth || 1280;
      const fvh = win.innerHeight || 800;
      if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= fvw || rect.top >= fvh) {
        return { offscreen: true, hitsTarget: false, hitTag: "offscreen", reason: "offscreen", width: rect.width, height: rect.height };
      }
    }
    const vv = win.visualViewport;
    const ox = vv?.offsetLeft ?? 0;
    const oy = vv?.offsetTop ?? 0;
    const vw = vv?.width ?? win.innerWidth;
    const vh = vv?.height ?? win.innerHeight;
    let left = Math.max(rect.left, ox);
    let right = Math.min(rect.right, ox + vw);
    let top = Math.max(rect.top, oy);
    let bottom = Math.min(rect.bottom, oy + vh);
    if (right <= left || bottom <= top) {
      if (!canScroll) {
        return { hitsTarget: true, scrolledOut: true, width: rect.width, height: rect.height };
      }
      if (typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        const scrolledRect = el.getBoundingClientRect();
        if (scrolledRect && scrolledRect.width > 0 && scrolledRect.height > 0) {
          rect = scrolledRect;
          const nvv = win.visualViewport;
          const nox = nvv?.offsetLeft ?? 0;
          const noy = nvv?.offsetTop ?? 0;
          const nvw = nvv?.width ?? win.innerWidth;
          const nvh = nvv?.height ?? win.innerHeight;
          left = Math.max(rect.left, nox);
          right = Math.min(rect.right, nox + nvw);
          top = Math.max(rect.top, noy);
          bottom = Math.min(rect.bottom, noy + nvh);
        }
      }
      if (right <= left || bottom <= top) {
        return { offscreen: true, hitsTarget: false, hitTag: "offscreen", reason: "offscreen", width: rect.width, height: rect.height };
      }
    }

    const control =
      (typeof HTMLInputElement !== "undefined" && el instanceof HTMLInputElement) ||
      (typeof HTMLButtonElement !== "undefined" && el instanceof HTMLButtonElement) ||
      (typeof HTMLSelectElement !== "undefined" && el instanceof HTMLSelectElement) ||
      (typeof HTMLTextAreaElement !== "undefined" && el instanceof HTMLTextAreaElement)
        ? el
        : null;
    const accepted = new Set([el, ...(control?.labels ? Array.from(control.labels) : [])]);
    const interactiveSel = 'button,a[href],input,select,textarea,[role="button"],[role="checkbox"],[role="combobox"],[role="link"],[role="menuitem"],[role="option"],[role="radio"],[role="switch"],[role="tab"],[role="textbox"]';
    const rootInteractive = el.closest?.(interactiveSel);
    if (rootInteractive) accepted.add(rootInteractive);

    const hitAt = (x, y) => {
      const root = el.getRootNode?.() ?? el.ownerDocument;
      let node = typeof ShadowRoot !== "undefined" && root instanceof ShadowRoot
        ? root.elementFromPoint(x, y)
        : (el.ownerDocument || document).elementFromPoint(x, y);
      while (node?.shadowRoot) {
        const inner = node.shadowRoot.elementFromPoint(x, y);
        if (!inner || inner === node) break;
        node = inner;
      }
      return node;
    };

    const matchesTarget = (node) => {
      for (let cur = node; cur; cur = cur.parentNode || cur.host) {
        if (accepted.has(cur)) return true;
        if (cur.assignedSlot) {
          if (accepted.has(cur.assignedSlot)) return true;
        }
      }
      return false;
    };

    const cx = (left + right) / 2;
    const cy = (top + bottom) / 2;
    const dx = Math.max(2, (right - left) * 0.25);
    const dy = Math.max(2, (bottom - top) * 0.25);
    const candidates = [
      { x: cx, y: cy },
      { x: left + dx, y: top + dy },
      { x: right - dx, y: top + dy },
      { x: left + dx, y: bottom - dy },
      { x: right - dx, y: bottom - dy },
    ];
    let firstHitTag = null;
    for (const pt of candidates) {
      const hit = hitAt(pt.x, pt.y);
      if (firstHitTag === null) firstHitTag = hit?.tagName?.toLowerCase() ?? null;
      if (hit && matchesTarget(hit)) {
        return { hitsTarget: true, point: pt, width: rect.width, height: rect.height };
      }
    }
    return { hitsTarget: false, hitTag: firstHitTag, point: { x: cx, y: cy }, width: rect.width, height: rect.height };
  }`;
}

/**
 * Function declaration for Runtime.callFunctionOn to set values semantically across
 * inputs, textareas, checkboxes, radios, native selects, contenteditable elements, and tabs.
 * @returns {string}
 */
export function smartSetValueFunctionDeclaration() {
  return `function (value) {
    const val = String(value);
    const role = this.getAttribute ? this.getAttribute("role") : null;
    if (this.isConnected !== false && typeof this.scrollIntoView === "function") {
      this.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    }
    const ensureEditable = (label, checkReadOnly = false) => {
      if (!this.isConnected) throw new Error(label + " is no longer connected");
      if (this.matches(":disabled") || this.getAttribute("aria-disabled") === "true") {
        throw new Error(label + " is disabled");
      }
      if (checkReadOnly && (this instanceof HTMLInputElement || this instanceof HTMLTextAreaElement) && this.readOnly) {
        throw new Error(label + " is read-only");
      }
    };
    const resultStatus = (status) => {
      const rect = typeof this.getBoundingClientRect === "function" ? this.getBoundingClientRect() : null;
      return rect && rect.width > 0 && rect.height > 0
        ? { status, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, __cursorMove: true }
        : { status };
    };
    const emit = () => {
      this.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      this.dispatchEvent(new Event("change", { bubbles: true }));
    };

    if (this instanceof HTMLInputElement && (this.type === "checkbox" || this.type === "radio")) {
      const kind = this.type === "radio" ? "Radio button" : role === "switch" ? "Switch" : "Checkbox";
      if (!["0", "1", "false", "true"].includes(val)) throw new Error(kind + " value must be 0, 1, false, or true");
      ensureEditable(kind);
      const checked = val === "1" || val === "true";
      const changed = this.checked !== checked || (this.type === "checkbox" && this.indeterminate);
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "checked")?.set;
      this.focus();
      if (setter) setter.call(this, checked); else this.checked = checked;
      if (this.type === "checkbox") this.indeterminate = false;
      if (changed) emit();
      return resultStatus("done");
    }

    if (this instanceof HTMLSelectElement) {
      ensureEditable("Select");
      const options = Array.from(this.options);
      let opt = options.find((o) => o.value === val);
      if (!opt) {
        const byLabel = options.filter((o) => o.label === val || o.text.trim() === val);
        if (byLabel.length !== 1) {
          throw new Error(byLabel.length === 0 ? "Select option not found: " + val : "Select option label is ambiguous: " + val);
        }
        opt = byLabel[0];
      }
      if (opt.disabled) throw new Error("Select option is disabled: " + val);
      this.focus();
      const changed = !opt.selected;
      opt.selected = true;
      if (changed) emit();
      return resultStatus("done");
    }

    if (this instanceof HTMLInputElement || this instanceof HTMLTextAreaElement) {
      if (this instanceof HTMLInputElement && this.type === "file") {
        throw new Error("File inputs require browser_upload_files");
      }
      ensureEditable("Input", true);
      const win = this.ownerDocument?.defaultView || window;
      const cke = win?.CKEDITOR?.instances;
      if (cke && typeof cke === "object") {
        for (const inst of Object.values(cke)) {
          if (inst && (inst.element?.$ === this || (this.id && inst.name === this.id) || (this.name && inst.name === this.name))) {
            inst.setData?.(val);
            inst.updateElement?.();
            return resultStatus("done");
          }
        }
      }
      const tiny = this.id ? win?.tinymce?.get?.(this.id) : null;
      if (tiny && typeof tiny.setContent === "function") {
        tiny.setContent(val);
        tiny.save?.();
        return resultStatus("done");
      }
      this.focus();
      const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(this), "value");
      if (descriptor?.set) descriptor.set.call(this, val); else this.value = val;
      try {
        this.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, data: val, inputType: "insertText" }));
      } catch {
        this.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      }
      this.dispatchEvent(new Event("change", { bubbles: true }));
      return Object.assign(resultStatus("done"), { value: String(this.value ?? "") });
    }

    if (role === "tab") {
      ensureEditable("Tab");
      return this.getAttribute("aria-selected") === "true" ? resultStatus("done") : resultStatus("needs-click");
    }

    const ck5 = this.ckeditorInstance || this.closest?.(".ck-editor__editable")?.ckeditorInstance;
    if (ck5 && typeof ck5.setData === "function") {
      ensureEditable("Editable element");
      ck5.setData(val);
      return resultStatus("done");
    }
    const quill = this.__quill || this.closest?.(".ql-container")?.__quill;
    if (quill && typeof quill.setText === "function") {
      ensureEditable("Editable element");
      quill.setText(val);
      return resultStatus("done");
    }
    if (this instanceof HTMLElement && this.isContentEditable) {
      ensureEditable("Editable element");
      this.focus();
      this.textContent = val;
      this.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, data: val, inputType: "insertText" }));
      this.dispatchEvent(new Event("change", { bubbles: true }));
      return resultStatus("done");
    }

    if (typeof this.focus === "function") this.focus();
    const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(this), "value");
    if (descriptor?.set) descriptor.set.call(this, val); else this.value = val;
    emit();
    return resultStatus("done");
  }`;
}

/**
 * Function declaration for Runtime.callFunctionOn on an HTMLSelectElement.
 * @returns {string}
 */
export function selectOptionFunctionDeclaration() {
  return `function (specList) {
    if (!(this instanceof HTMLSelectElement)) throw new Error("Target element is not a <select>");
    if (this.disabled) throw new Error("Select element is disabled");
    if (typeof this.scrollIntoView === "function") {
      this.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    }
    if (typeof this.focus === "function") this.focus();
    const wanted = Array.isArray(specList) ? specList : [specList];
    const options = Array.from(this.options);
    const chosen = [];
    for (const spec of wanted) {
      let opt = null;
      if (typeof spec === "string") {
        opt = options.find((o) => o.value === spec) || options.find((o) => o.label === spec || o.text.trim() === spec);
      } else if (spec && typeof spec === "object") {
        if (spec.index !== undefined) opt = options[spec.index];
        else if (spec.value !== undefined) opt = options.find((o) => o.value === spec.value);
        else if (spec.label !== undefined) opt = options.find((o) => o.label === spec.label || o.text.trim() === spec.label);
      }
      if (!opt) throw new Error("Select option not found: " + JSON.stringify(spec));
      if (opt.disabled) throw new Error("Select option is disabled: " + opt.text);
      chosen.push(opt);
    }
    if (!this.multiple) {
      for (const o of options) o.selected = o === chosen[0];
    } else {
      for (const o of options) o.selected = chosen.includes(o);
    }
    this.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    this.dispatchEvent(new Event("change", { bubbles: true }));
    return chosen.map((o) => o.value);
  }`;
}

/**
 * Inspect DOM elements at viewport coordinate (x, y) and generate ranked locators.
 * @param {number} x
 * @param {number} y
 * @returns {string}
 */
export function inspectElementAtPointExpression(x, y) {
  return `(() => {
    const px = ${Number(x)};
    const py = ${Number(y)};
    ${SHARED_DOM_HELPERS}
    const stack = document.elementsFromPoint(px, py);
    const results = [];
    const seen = new Set();

    const expandShadow = (el) => {
      if (!el || seen.has(el)) return;
      seen.add(el);
      const tag = el.tagName.toLowerCase();
      const role = implicitRoleOf(el) || null;
      const ariaName = accessibleNameOf(el) || null;
      const testId = el.getAttribute("data-testid") || el.getAttribute("data-test-id") || el.getAttribute("data-test") || null;
      const rect = el.getBoundingClientRect();
      const candidates = [];
      if (testId) candidates.push("testid=" + testId);
      if (role && ariaName && ariaName.length <= 60) candidates.push("role=" + role + "[name=" + JSON.stringify(ariaName) + "]");
      if (el.id && !/^\\d|:/.test(el.id)) candidates.push("css=#" + CSS.escape(el.id));
      const lbl = labelTextFor(el);
      if (lbl && lbl.length <= 60) candidates.push("label=" + lbl);
      const visibleText = (el.innerText || el.value || "").replace(/\\s+/g, " ").trim();
      if (visibleText && visibleText.length <= 60 && !candidates.some((c) => c.includes(visibleText))) {
        candidates.push("text=" + JSON.stringify(visibleText));
      }
      const cls = Array.from(el.classList || []).filter((c) => c && !/^[0-9]|[:]/.test(c)).slice(0, 2);
      candidates.push("css=" + tag + (cls.length ? "." + cls.map((c) => CSS.escape(c)).join(".") : ""));
      results.push({
        tagName: tag,
        role,
        ariaName: ariaName ? ariaName.slice(0, 120) : null,
        visibleText: visibleText ? visibleText.slice(0, 120) : null,
        testId,
        boundingBox: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
        candidates,
      });
      if (el.shadowRoot) {
        for (const inner of el.shadowRoot.elementsFromPoint(px, py)) {
          if (inner !== el && results.length < 5) expandShadow(inner);
        }
      }
    };

    for (const el of stack) {
      if (results.length >= 5) break;
      expandShadow(el);
    }
    return { x: px, y: py, elements: results };
  })()`;
}

/**
 * Extract a compact, noise-stripped visible DOM snapshot with same-origin iframe expansion.
 * @param {number} [maxChars]
 * @returns {string}
 */
export function domSnapshotExpression(maxChars = 24_000) {
  return `(() => {
    const limit = ${Math.max(1_000, Number(maxChars) || 24_000)};
    const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "PATH", "DEFS", "META", "LINK"]);
    const ATTRS = ["id", "name", "role", "type", "href", "placeholder", "aria-label", "data-testid", "value", "disabled", "checked"];
    const out = [];
    let length = 0;
    let truncated = false;

    const pushLine = (line) => {
      if (truncated) return;
      if (length + line.length + 1 > limit) {
        truncated = true;
        out.push("...(truncated)");
        return;
      }
      out.push(line);
      length += line.length + 1;
    };

    const walk = (node, depth, frameDepth) => {
      if (truncated || !node) return;
      if (node.nodeType === 3) {
        const txt = (node.textContent || "").replace(/\\s+/g, " ").trim();
        if (txt) pushLine("  ".repeat(depth) + JSON.stringify(txt.slice(0, 200)));
        return;
      }
      if (node.nodeType !== 1) return;
      if (SKIP_TAGS.has(node.tagName)) return;
      const win = node.ownerDocument?.defaultView || window;
      const style = win.getComputedStyle(node);
      if (style && (style.display === "none" || style.visibility === "hidden")) return;

      const tag = node.tagName.toLowerCase();
      const attrs = [];
      for (const name of ATTRS) {
        let val = name === "value" && "value" in node ? node.value : node.getAttribute(name);
        if (val === null || val === undefined || val === "") continue;
        if (name === "disabled" || name === "checked") val = "true";
        attrs.push(name + "=" + JSON.stringify(String(val).slice(0, 120)));
      }
      const isWrapper = (tag === "div" || tag === "span") && attrs.length === 0;
      const nextDepth = isWrapper ? depth : depth + 1;
      if (!isWrapper) {
        pushLine("  ".repeat(depth) + "<" + tag + (attrs.length ? " " + attrs.join(" ") : "") + ">");
      }
      if (tag === "iframe" && frameDepth < 3 && node.contentDocument?.body) {
        pushLine("  ".repeat(nextDepth) + "<!-- same-origin iframe -->");
        walk(node.contentDocument.body, nextDepth + 1, frameDepth + 1);
        return;
      }
      if (node.shadowRoot) {
        for (const child of node.shadowRoot.childNodes) walk(child, nextDepth, frameDepth);
      }
      for (const child of node.childNodes) walk(child, nextDepth, frameDepth);
    };

    if (document.body) walk(document.body, 0, 0);
    return { title: document.title || "", url: location.href, truncated, snapshot: out.join("\\n") };
  })()`;
}
