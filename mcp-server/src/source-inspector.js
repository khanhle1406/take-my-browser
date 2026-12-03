/**
 * Self-contained in-page UI framework source inspector (React Fiber 16-19, Vue 3, Svelte)
 * and Set-of-Mark (SoM) labeled screenshot overlay helpers.
 */

/**
 * Function declaration executed in the page's main world via `Runtime.callFunctionOn`
 * on a DOM Element (or via `sourceInspectAtPointExpression(x, y)`).
 * @returns {string}
 */
export function sourceInspectFunctionDeclaration() {
  return `function () {
    const el = this;
    if (!el || el.nodeType !== 1) return null;

    const sanitizeValue = (val, depth = 0) => {
      if (val === null || val === undefined) return val;
      const t = typeof val;
      if (t === "boolean" || t === "number") return Number.isFinite(val) || t === "boolean" ? val : null;
      if (t === "string") return val.length > 160 ? val.slice(0, 160) + "..." : val;
      if (t === "function") return "[Function " + (val.name || "anonymous") + "]";
      if (depth >= 2) return Array.isArray(val) ? "[Array(" + val.length + ")]" : "[Object]";
      if (Array.isArray(val)) return val.slice(0, 8).map((v) => sanitizeValue(v, depth + 1));
      if (t === "object") {
        if (val.nodeType) return "<" + String(val.tagName || "node").toLowerCase() + ">";
        if (val.$$typeof) return "[ReactElement]";
        const out = {};
        let count = 0;
        for (const k of Object.keys(val)) {
          if (k === "children" || k.startsWith("_")) continue;
          if (count >= 12) break;
          try {
            out[k] = sanitizeValue(val[k], depth + 1);
            count += 1;
          } catch {
            out[k] = "[Unserializable]";
          }
        }
        return out;
      }
      return String(val).slice(0, 120);
    };

    const parseDebugStack = (stackStr) => {
      if (typeof stackStr !== "string") return null;
      const match = /\\(?([^()\\s]+\\.(?:[jt]sx?|mjs|svelte|vue)):(\\d+):(\\d+)\\)?/u.exec(stackStr);
      if (!match) return null;
      return {
        fileName: match[1],
        lineNumber: Number(match[2]),
        columnNumber: Number(match[3]),
      };
    };

    const getReactFiber = (node) => {
      for (const k of Object.keys(node)) {
        if (k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$")) {
          return node[k];
        }
      }
      return null;
    };

    const fiber = getReactFiber(el);
    if (fiber) {
      const readName = (f) => {
        const type = f?.type;
        if (!type) return null;
        if (typeof type === "string") return null;
        return type.displayName || type.name || type.render?.displayName || type.render?.name || type.type?.displayName || type.type?.name || null;
      };
      const readSource = (f) => {
        const src = f?._debugSource || f?.type?._debugSource || null;
        if (src && src.fileName) {
          return {
            fileName: String(src.fileName),
            lineNumber: Number.isFinite(src.lineNumber) ? src.lineNumber : null,
            columnNumber: Number.isFinite(src.columnNumber) ? src.columnNumber : null,
          };
        }
        if (f?._debugStack?.stack) {
          return parseDebugStack(f._debugStack.stack);
        }
        return null;
      };

      const hierarchy = [];
      let primary = null;
      const seen = new Set();
      let cur = fiber;
      for (let hops = 0; cur && hops < 40 && hierarchy.length < 6; hops++) {
        const isUserComponent = typeof cur.type !== "string" && cur.type !== null && cur.type !== undefined;
        if (isUserComponent && !seen.has(cur)) {
          seen.add(cur);
          const componentName = readName(cur) || "AnonymousComponent";
          const src = readSource(cur);
          const item = {
            componentName,
            source: src,
            props: sanitizeValue(cur.memoizedProps || cur.pendingProps || {}),
          };
          if (!primary && (src || componentName !== "AnonymousComponent")) {
            primary = item;
          }
          hierarchy.push(item);
        }
        cur = cur._debugOwner || cur.return;
      }
      if (!primary && hierarchy.length > 0) primary = hierarchy[0];
      if (primary) {
        return {
          framework: "react",
          componentName: primary.componentName,
          fileName: primary.source?.fileName ?? null,
          lineNumber: primary.source?.lineNumber ?? null,
          columnNumber: primary.source?.columnNumber ?? null,
          props: primary.props,
          hierarchy: hierarchy.map((h) => ({
            componentName: h.componentName,
            fileName: h.source?.fileName ?? null,
            lineNumber: h.source?.lineNumber ?? null,
          })),
        };
      }
    }

    const vueInst = el.__vueParentComponent || el.__vnode?.component || null;
    if (vueInst) {
      const compType = vueInst.type || {};
      return {
        framework: "vue",
        componentName: compType.name || compType.__name || "AnonymousVueComponent",
        fileName: compType.__file || null,
        lineNumber: null,
        columnNumber: null,
        props: sanitizeValue(vueInst.props || {}),
        hierarchy: [],
      };
    }

    if (el.__svelte_meta?.loc) {
      const loc = el.__svelte_meta.loc;
      return {
        framework: "svelte",
        componentName: null,
        fileName: loc.file || null,
        lineNumber: Number.isFinite(loc.line) ? loc.line : null,
        columnNumber: Number.isFinite(loc.column) ? loc.column : null,
        props: {},
        hierarchy: [],
      };
    }

    return null;
  }`;
}

/**
 * Inspect framework source at viewport coordinates (x, y) in the main world.
 * @param {number} x
 * @param {number} y
 * @returns {string}
 */
export function sourceInspectAtPointExpression(x, y) {
  return `(() => {
    const target = document.elementFromPoint(${Number(x)}, ${Number(y)});
    if (!target) return null;
    return (${sourceInspectFunctionDeclaration()}).call(target);
  })()`;
}

/**
 * Install temporary numbered Set-of-Mark (SoM) badges over interactive elements for labeled screenshots.
 * @param {Array<{index:string|number, x:number, y:number, width?:number, height?:number}>} items
 * @returns {string}
 */
export function somOverlayInstallExpression(items = []) {
  const safeItems = Array.isArray(items) ? items.slice(0, 60) : [];
  return `(() => {
    const EXISTING_ID = "__codex_bu_som_overlay__";
    const old = document.getElementById(EXISTING_ID);
    if (old) old.remove();
    const root = document.createElement("div");
    root.id = EXISTING_ID;
    root.setAttribute("aria-hidden", "true");
    root.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483647;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;";
    const entries = ${JSON.stringify(safeItems)};
    for (const item of entries) {
      if (!Number.isFinite(item.x) || !Number.isFinite(item.y)) continue;
      const box = document.createElement("div");
      const w = Math.max(8, Number(item.width) || 18);
      const h = Math.max(8, Number(item.height) || 14);
      const left = Math.max(0, Math.min(window.innerWidth - 28, Math.round(item.x)));
      const top = Math.max(0, Math.min(window.innerHeight - 18, Math.round(item.y)));
      box.style.cssText = "position:fixed;left:" + left + "px;top:" + top + "px;width:" + Math.round(w) + "px;height:" + Math.round(h) + "px;border:1.5px solid #ef4444;border-radius:3px;box-sizing:border-box;pointer-events:none;";
      const tag = document.createElement("span");
      tag.textContent = "[" + String(item.index) + "]";
      tag.style.cssText = "position:absolute;left:-1px;top:-14px;background:#dc2626;color:#fff;font-size:10px;line-height:12px;font-weight:700;padding:0 3px;border-radius:2px;white-space:nowrap;";
      box.appendChild(tag);
      root.appendChild(box);
    }
    (document.documentElement || document.body).appendChild(root);
    return { count: entries.length };
  })()`;
}

/**
 * Remove the temporary Set-of-Mark screenshot overlay.
 * @returns {string}
 */
export function somOverlayRemoveExpression() {
  return `(() => {
    const el = document.getElementById("__codex_bu_som_overlay__");
    if (el) el.remove();
    return { removed: true };
  })()`;
}
