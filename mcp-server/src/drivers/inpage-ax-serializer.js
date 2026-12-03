/**
 * Self-contained in-page accessibility tree extractor used by WebDriver BiDi (Firefox/Zen)
 * and WebDriver Classic (Safari) drivers.
 * Walks the live DOM + open Shadow DOM roots and outputs CDP-compatible `AXNode[]` plus stores
 * Element references in `globalThis.__buAxNodes` (`Map<number, Element>`) so element actions
 * (`click`, `setValue`, `focus`, `getBoxModel`, `resolveNode`) work uniformly across browsers.
 *
 * @returns {string}
 */
export function inpageAxTreeExpression() {
  return `(() => {
    const store = new Map();
    globalThis.__buAxNodes = store;
    const nodes = [];
    let nextId = 1;

    const IMPLICIT_ROLES = {
      A: (el) => (el.hasAttribute("href") ? "link" : "generic"),
      BUTTON: () => "button",
      INPUT: (el) => {
        const t = String(el.type || "text").toLowerCase();
        if (t === "checkbox") return "checkbox";
        if (t === "radio") return "radio";
        if (t === "button" || t === "submit" || t === "reset") return "button";
        if (t === "range") return "slider";
        if (t === "search") return "searchbox";
        return "textbox";
      },
      SELECT: () => "combobox",
      TEXTAREA: () => "textbox",
      H1: () => "heading",
      H2: () => "heading",
      H3: () => "heading",
      H4: () => "heading",
      H5: () => "heading",
      H6: () => "heading",
      IMG: () => "image",
      UL: () => "list",
      OL: () => "list",
      LI: () => "listitem",
      TABLE: () => "table",
      TR: () => "row",
      TH: () => "columnheader",
      TD: () => "cell",
      NAV: () => "navigation",
      MAIN: () => "main",
      HEADER: () => "banner",
      FOOTER: () => "contentinfo",
      DIALOG: () => "dialog",
    };

    const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "PATH"]);

    const isVisible = (el) => {
      if (!el || el.nodeType !== 1) return false;
      if (el.hidden || el.getAttribute("aria-hidden") === "true") return false;
      const st = globalThis.getComputedStyle(el);
      if (!st || st.display === "none" || st.visibility === "hidden") return false;
      return true;
    };

    const accessibleName = (el) => {
      const aria = el.getAttribute("aria-label");
      if (aria && aria.trim()) return aria.trim();
      const labelledBy = el.getAttribute("aria-labelledby");
      if (labelledBy) {
        const parts = labelledBy.split(/\\s+/).map((id) => document.getElementById(id)?.innerText?.trim()).filter(Boolean);
        if (parts.length > 0) return parts.join(" ");
      }
      if (el.id) {
        const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        if (lbl?.innerText?.trim()) return lbl.innerText.trim();
      }
      const alt = el.getAttribute("alt") || el.getAttribute("title") || el.getAttribute("placeholder");
      if (alt && alt.trim()) return alt.trim();
      if (el.tagName === "INPUT" && ["button", "submit", "reset"].includes(String(el.type).toLowerCase())) {
        return String(el.value || "").trim();
      }
      if (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT") {
        const parentLabel = el.closest("label");
        if (parentLabel?.innerText?.trim()) return parentLabel.innerText.trim();
        return "";
      }
      const txt = (el.innerText ?? el.textContent ?? "").replace(/\\s+/g, " ").trim();
      return txt.slice(0, 200);
    };

    const readRole = (el) => {
      const explicit = el.getAttribute("role");
      if (explicit && explicit.trim()) return explicit.trim().split(/\\s+/)[0];
      const fn = IMPLICIT_ROLES[el.tagName];
      return fn ? fn(el) : "generic";
    };

    const rootNode = {
      nodeId: "ax-1",
      role: { value: "RootWebArea" },
      name: { value: document.title || "" },
      backendDOMNodeId: 1,
      childIds: [],
    };
    nodes.push(rootNode);
    store.set(1, document.documentElement);
    nextId = 2;

    const visit = (node, parentAxNode, depth) => {
      if (nodes.length >= 2500 || depth > 40) return;
      if (node.nodeType === 3) {
        const txt = (node.nodeValue || "").replace(/\\s+/g, " ").trim();
        if (!txt) return;
        const idNum = nextId++;
        const idStr = "ax-" + idNum;
        nodes.push({
          nodeId: idStr,
          parentId: parentAxNode.nodeId,
          role: { value: "StaticText" },
          name: { value: txt.slice(0, 200) },
          backendDOMNodeId: idNum,
          childIds: [],
        });
        parentAxNode.childIds.push(idStr);
        return;
      }
      if (node.nodeType !== 1 || SKIP_TAGS.has(node.tagName) || !isVisible(node)) return;

      const role = readRole(node);
      const idNum = nextId++;
      const idStr = "ax-" + idNum;
      store.set(idNum, node);

      const props = [];
      if (node.disabled || node.getAttribute("aria-disabled") === "true") props.push({ name: "disabled", value: { value: true } });
      if (node.required || node.getAttribute("aria-required") === "true") props.push({ name: "required", value: { value: true } });
      if (document.activeElement === node) props.push({ name: "focused", value: { value: true } });
      if (role === "checkbox" || role === "radio" || role === "switch") {
        props.push({ name: "checked", value: { value: Boolean(node.checked || node.getAttribute("aria-checked") === "true") } });
      }
      const exp = node.getAttribute("aria-expanded");
      if (exp === "true" || exp === "false") props.push({ name: "expanded", value: { value: exp === "true" } });
      const sel = node.getAttribute("aria-selected");
      if (sel === "true" || sel === "false") props.push({ name: "selected", value: { value: sel === "true" } });
      if (/^H[1-6]$/.test(node.tagName)) props.push({ name: "level", value: { value: Number(node.tagName[1]) } });

      let valueObj;
      if (node.tagName === "INPUT" || node.tagName === "TEXTAREA") {
        valueObj = { value: node.type === "password" ? "***" : String(node.value || "") };
      } else if (node.tagName === "SELECT") {
        const opt = node.options?.[node.selectedIndex];
        valueObj = { value: opt ? opt.text : String(node.value || "") };
      }

      const axNode = {
        nodeId: idStr,
        parentId: parentAxNode.nodeId,
        role: { value: role },
        name: { value: accessibleName(node) },
        ...(valueObj ? { value: valueObj } : {}),
        ...(props.length > 0 ? { properties: props } : {}),
        backendDOMNodeId: idNum,
        childIds: [],
      };
      nodes.push(axNode);
      parentAxNode.childIds.push(idStr);

      if (node.shadowRoot) {
        for (const child of node.shadowRoot.childNodes) visit(child, axNode, depth + 1);
      }
      for (const child of node.childNodes) visit(child, axNode, depth + 1);
    };

    const start = document.body || document.documentElement;
    if (start) {
      for (const child of start.childNodes) visit(child, rootNode, 0);
    }
    return { nodes };
  })()`;
}
