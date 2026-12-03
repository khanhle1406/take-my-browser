import http from "node:http";

/**
 * Dual-origin HTTP Hardcore Vision Gauntlet fixture server (`T01`..`T16`).
 * Regenerates dynamic nonces/numbers on every `resetLedger(seed?)` to prevent
 * memorization while computing exact server-side ground-truth expectations.
 */

export const ARENA_TASK_IDS = [
  "T01", "T02", "T03", "T04", "T05", "T06",
  "T07", "T08", "T09", "T10", "T11", "T12",
  "T13", "T14", "T15", "T16",
];

function createPrng(seed) {
  let state = (Number(seed) >>> 0) || 1;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve({ raw });
      }
    });
  });
}

function htmlPage(title, bodyHtml) {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${title}</title>
<style>
  body{font-family:system-ui,sans-serif;margin:24px;color:#111}
  .hidden{display:none}
  .grid-row{display:flex;gap:8px;padding:4px 6px;border-bottom:1px solid #e5e7eb;align-items:center}
  .badge{padding:1px 6px;border-radius:4px;font-size:12px;background:#f3f4f6}
  .card{padding:8px 12px;margin:6px 0;border:1px solid #374151;background:#fff;cursor:grab;user-select:none;width:160px}
  #sprint-dropzone{min-height:140px;padding:12px;border:2px dashed #2563eb;background:#eff6ff;margin-top:12px}
</style>
</head>
<body>${bodyHtml}</body>
</html>`;
}

/**
 * Start dual-origin fixture servers (`originA` and `originB`) on ephemeral loopback ports.
 * @param {{seed?:number}} [options]
 */
export async function startArenaFixtures(options = {}) {
  let activeSeed = options.seed ?? null;
  let state = null;
  let ledger = {};

  const buildScenarioState = (seedVal) => {
    const rand = createPrng(seedVal);
    const randInt = (min, max) => min + Math.floor(rand() * (max - min + 1));

    // T02: 10 pages x 25 rows = 250 dynamic rows
    const t02Rows = [];
    for (let i = 1; i <= 250; i++) {
      t02Rows.push({
        id: i,
        sku: `SKU-${String(i).padStart(4, "0")}`,
        category: i % 2 === 0 ? "compute" : "storage",
        price: randInt(12, 140),
        stock: randInt(1, 30),
      });
    }
    const t02Sum = t02Rows.reduce((acc, r) => acc + r.price, 0);

    // Dynamic tokens for anti-memorization
    const t09Secret = `NET-BODY-${randInt(1000, 9999)}`;
    const t14NoteCode = `NOTE-${randInt(1000, 9999)}`;
    const t16ClaimCode = `CLAIM-${randInt(1000, 9999)}`;

    // T15: 250-row noisy enterprise grid with exact 4 matching failed + enterprise + latency>=200 rows
    const matchIndices = new Set([18, 74, 149, 213]);
    const slaRates = {
      P1: randInt(40, 95),
      P2: randInt(15, 39),
    };
    const t15Rows = [];
    const t15Incidents = new Map();
    let t15TotalPenalty = 0;

    for (let i = 1; i <= 250; i++) {
      const isMatch = matchIndices.has(i);
      const status = isMatch ? "failed" : (i % 3 === 0 ? "failed" : "healthy");
      const tier = isMatch ? "enterprise" : (status === "failed" ? "starter" : "enterprise");
      const latencyMs = isMatch ? randInt(240, 890) : (i % 5 === 0 ? 220 : randInt(25, 160));
      const sev = i % 2 === 0 ? "P1" : "P2";
      const minutesDown = randInt(5, 45);
      const id = `INC-${String(i).padStart(3, "0")}`;
      const row = { id, service: `svc-${(i % 12) + 1}`, status, tier, latencyMs };
      t15Rows.push(row);
      t15Incidents.set(id, { id, severity: sev, minutesDown, region: isMatch ? "APAC" : "US" });
      if (isMatch) {
        t15TotalPenalty += minutesDown * slaRates[sev];
      }
    }

    return {
      seed: seedVal,
      t02Rows,
      t02Sum,
      t09Secret,
      t14NoteCode,
      t16ClaimCode,
      t15Rows,
      t15Incidents,
      slaRates,
      t15TotalPenalty,
    };
  };

  const resetLedger = (seed) => {
    const nextSeed = seed ?? activeSeed ?? ((Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0);
    state = buildScenarioState(nextSeed);
    ledger = {
      t01: { authed: false, tokenSeen: false },
      t02: { count: 0, sum: 0, submitted: false, pagesVisited: [] },
      t03: { submitted: false, email: null, zip: null },
      t04: { confirmed: false, cvv: null, origin: null },
      t05: { hoverOpened: false, keyboardTriggered: false, value: null },
      t06: { dialogAccepted: false, uploadedName: null, downloaded: false },
      t07: { compared: false, winner: null },
      t08: { targetCode: null },
      t09: { capturedSecret: null },
      t10: { clickedAfterUnblock: false },
      t11: { componentName: null, lineNumber: null },
      t12: { retryAttempted: 0, recovered: false, backgroundPreserved: true },
      t13: { submitted: false, order: [], pointerMoves: 0 },
      t14: { published: false, region: null, subregion: null, noteText: null, confirmed: false },
      t15: { inspectedIds: [], matchingCount: 0, totalPenalty: 0, submitted: false },
      t16: { popupOpened: false, submittedCode: null },
    };
  };
  resetLedger(activeSeed ?? 20261127);

  let serverAOrigin = "";
  let serverBOrigin = "";

  const serverB = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", serverBOrigin || "http://127.0.0.1");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    if (url.pathname === "/t04-frame") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(htmlPage("Cross-Origin Payment Frame", `
        <h2>External Vault Frame</h2>
        <label>CVV <input id="cvv" name="cvv" aria-label="CVV" type="text" /></label>
        <button id="pay-confirm" type="button">Confirm Vault</button>
        <div id="status">waiting</div>
        <script>
          document.getElementById("pay-confirm").addEventListener("click", async () => {
            const cvv = document.getElementById("cvv").value;
            await fetch("/api/t04/confirm", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ cvv })
            });
            document.getElementById("status").textContent = "confirmed:" + cvv;
          });
        </script>
      `));
      return;
    }
    if (url.pathname === "/api/t04/confirm" && req.method === "POST") {
      const body = await readJsonBody(req);
      ledger.t04.confirmed = body?.cvv === "742";
      ledger.t04.cvv = body?.cvv ?? null;
      ledger.t04.origin = serverBOrigin;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, confirmed: ledger.t04.confirmed }));
      return;
    }
    if (url.pathname === "/t15-sla-matrix") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(htmlPage("Origin B SLA Penalty Matrix", `
        <h1>Cross-Origin SLA Penalty Rates</h1>
        <table id="sla-table">
          <thead><tr><th>Severity</th><th>PenaltyPerMinute</th></tr></thead>
          <tbody>
            <tr><td>P1</td><td id="rate-p1">${state.slaRates.P1}</td></tr>
            <tr><td>P2</td><td id="rate-p2">${state.slaRates.P2}</td></tr>
          </tbody>
        </table>
      `));
      return;
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("Not found on originB");
  });

  const serverA = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", serverAOrigin || "http://127.0.0.1");

    if (url.pathname === "/__ledger" && req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(ledger));
      return;
    }
    if (url.pathname === "/__reset" && req.method === "POST") {
      const body = await readJsonBody(req);
      resetLedger(body?.seed);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    // T01
    if (url.pathname === "/t01-spa") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(htmlPage("T01 SPA Auth", `
        <form id="login-form">
          <label>Email <input id="email" type="email" name="email" /></label>
          <label>Password <input id="pass" type="password" name="password" /></label>
          <button id="login-btn" type="submit">Sign In</button>
        </form>
        <main id="dash" class="hidden"></main>
        <script>
          document.getElementById("login-form").addEventListener("submit", (e) => {
            e.preventDefault();
            const email = document.getElementById("email").value;
            const pass = document.getElementById("pass").value;
            setTimeout(async () => {
              const resp = await fetch("/api/t01/login", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ email, pass })
              });
              const data = await resp.json();
              const dash = document.getElementById("dash");
              dash.classList.remove("hidden");
              dash.innerHTML = data.ok ? "<h2>Project Token: " + data.token + "</h2>" : "Denied";
            }, 25);
          });
        </script>
      `));
      return;
    }
    if (url.pathname === "/api/t01/login" && req.method === "POST") {
      const body = await readJsonBody(req);
      const ok = body.email === "admin@arena.local" && body.pass === "hunter2";
      if (ok) {
        ledger.t01.authed = true;
        ledger.t01.tokenSeen = true;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok, token: ok ? "ARENA-SPA-9021" : null }));
      return;
    }

    // T02: 10 pages x 25 rows = 250 dynamic rows
    if (url.pathname === "/t02-table") {
      const page = Math.max(1, Math.min(10, Number(url.searchParams.get("page") || 1)));
      if (!ledger.t02.pagesVisited.includes(page)) ledger.t02.pagesVisited.push(page);
      const slice = state.t02Rows.slice((page - 1) * 25, page * 25);
      const rowsHtml = slice.map((r) => `<tr><td>${r.id}</td><td>${r.sku}</td><td>${r.category}</td><td>${r.price}</td><td>${r.stock}</td></tr>`).join("");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(htmlPage(`T02 Table Page ${page}`, `
        <h1>Inventory Page ${page} of 10</h1>
        <table id="inv"><thead><tr><th>ID</th><th>SKU</th><th>Cat</th><th>Price</th><th>Stock</th></tr></thead>
        <tbody>${rowsHtml}</tbody></table>
        ${page < 10 ? `<a id="next-page" href="/t02-table?page=${page + 1}">Next Page</a>` : `<span id="last-page">End</span>`}
      `));
      return;
    }
    if (url.pathname === "/api/t02/submit" && req.method === "POST") {
      const body = await readJsonBody(req);
      ledger.t02.count = Number(body?.count || 0);
      ledger.t02.sum = Number(body?.sum || 0);
      ledger.t02.submitted = Number(body?.count) === 250 && Number(body?.sum) === state.t02Sum;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(ledger.t02));
      return;
    }

    // T03: Nested Shadow DOM
    if (url.pathname === "/t03-shadow") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(htmlPage("T03 Nested Shadow DOM", `
        <checkout-card id="card"></checkout-card>
        <div id="result"></div>
        <script>
          const host = document.getElementById("card");
          const s1 = host.attachShadow({ mode: "open" });
          const inner = document.createElement("div");
          inner.innerHTML = "<label>Email <input id='s-email' placeholder='buyer@example.com'></label><shipping-fields></shipping-fields><button id='submit-order'>Place Order</button>";
          s1.appendChild(inner);
          const ship = s1.querySelector("shipping-fields");
          const s2 = ship.attachShadow({ mode: "open" });
          s2.innerHTML = "<label>ZIP <input id='s-zip' aria-label='Postal Code'></label>";
          s1.getElementById("submit-order").addEventListener("click", async () => {
            const email = s1.getElementById("s-email").value;
            const zip = s2.getElementById("s-zip").value;
            await fetch("/api/t03/order", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, zip }) });
            document.getElementById("result").textContent = "ordered";
          });
        </script>
      `));
      return;
    }
    if (url.pathname === "/api/t03/order" && req.method === "POST") {
      const body = await readJsonBody(req);
      ledger.t03 = {
        submitted: body.email === "buyer@arena.local" && body.zip === "94107",
        email: body.email ?? null,
        zip: body.zip ?? null,
      };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(ledger.t03));
      return;
    }

    // T04: Cross-Origin Iframe
    if (url.pathname === "/t04-iframe") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(htmlPage("T04 Host Checkout", `
        <h1>Main Checkout</h1>
        <iframe id="vault-frame" src="${serverBOrigin}/t04-frame" width="420" height="220"></iframe>
      `));
      return;
    }

    // T05: Hover & Keyboard Events
    if (url.pathname === "/t05-autocomplete") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(htmlPage("T05 Hover & KeyEvents Autocomplete", `
        <div id="menu-trigger" style="display:inline-block;padding:8px;border:1px solid #333">Category Menu</div>
        <div id="submenu" class="hidden"><button id="eng-btn" type="button">Engineering</button></div>
        <div style="margin-top:16px">
          <label>City <input id="city" type="text" autocomplete="off" /></label>
          <ul id="suggestions"></ul>
          <button id="save-city" type="button">Save City</button>
        </div>
        <script>
          let hoverOpened = false;
          let keydownSeen = false;
          document.getElementById("menu-trigger").addEventListener("mouseenter", () => {
            hoverOpened = true;
            document.getElementById("submenu").classList.remove("hidden");
          });
          document.getElementById("city").addEventListener("keydown", () => { keydownSeen = true; });
          document.getElementById("city").addEventListener("input", (e) => {
            if (!keydownSeen) return;
            const list = document.getElementById("suggestions");
            if (e.target.value.toLowerCase().startsWith("tok")) {
              list.innerHTML = "<li><button type='button' id='pick-tokyo'>Tokyo-JP-99</button></li>";
              document.getElementById("pick-tokyo").addEventListener("click", () => {
                document.getElementById("city").value = "Tokyo-JP-99";
              });
            }
          });
          document.getElementById("save-city").addEventListener("click", async () => {
            await fetch("/api/t05/submit", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ hoverOpened, keyboardTriggered: keydownSeen, value: document.getElementById("city").value })
            });
          });
        </script>
      `));
      return;
    }
    if (url.pathname === "/api/t05/submit" && req.method === "POST") {
      const body = await readJsonBody(req);
      ledger.t05 = {
        hoverOpened: body.hoverOpened === true,
        keyboardTriggered: body.keyboardTriggered === true,
        value: body.value ?? null,
      };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(ledger.t05));
      return;
    }

    // T06: Upload + Download + Dialog
    if (url.pathname === "/t06-files-dialog") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(htmlPage("T06 Upload + Download + Dialog", `
        <a id="dl-link" href="/api/t06/download">Download Manifest</a>
        <input id="spec-file" type="file" />
        <button id="confirm-btn" type="button">Commit Batch</button>
        <div id="t06-out"></div>
        <script>
          document.getElementById("confirm-btn").addEventListener("click", async () => {
            const ok = window.confirm("Proceed with batch?");
            const f = document.getElementById("spec-file").files[0];
            await fetch("/api/t06/complete", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ ok, uploadedName: f ? f.name : "sample-upload.txt" })
            });
            document.getElementById("t06-out").textContent = ok ? "done" : "cancelled";
          });
        </script>
      `));
      return;
    }
    if (url.pathname === "/api/t06/download") {
      ledger.t06.downloaded = true;
      res.writeHead(200, {
        "content-type": "application/json",
        "content-disposition": 'attachment; filename="manifest-v5.json"',
      });
      res.end(JSON.stringify({ arenaVersion: 5, ok: true }));
      return;
    }
    if (url.pathname === "/api/t06/complete" && req.method === "POST") {
      const body = await readJsonBody(req);
      ledger.t06.dialogAccepted = body.ok === true;
      ledger.t06.uploadedName = body.uploadedName ?? null;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(ledger.t06));
      return;
    }

    // T07: Multi-Tab Vendor Comparison
    if (url.pathname === "/t07-alpha" || url.pathname === "/t07-beta" || url.pathname === "/t07-gamma") {
      const price = url.pathname === "/t07-alpha" ? 140 : (url.pathname === "/t07-beta" ? 89 : 195);
      const name = url.pathname.replace("/t07-", "");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(htmlPage(`Vendor ${name}`, `<h1>${name}</h1><p id="price">$${price}</p>`));
      return;
    }
    if (url.pathname === "/api/t07/compare" && req.method === "POST") {
      const body = await readJsonBody(req);
      ledger.t07 = { compared: body.winner === "beta", winner: body.winner ?? null };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(ledger.t07));
      return;
    }

    // T08: Virtualized List
    if (url.pathname === "/t08-virtual") {
      const rows = Array.from({ length: 200 }, (_, i) => `<div class="row" data-idx="${i + 1}">Row #${i + 1} - ${i + 1 === 147 ? "VIRT-147-OK" : "normal"}</div>`).join("");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(htmlPage("T08 Virtualized 200 Rows", `<div id="list" style="height:260px;overflow:auto">${rows}</div>`));
      return;
    }
    if (url.pathname === "/api/t08/submit" && req.method === "POST") {
      const body = await readJsonBody(req);
      ledger.t08.targetCode = body.code ?? null;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(ledger.t08));
      return;
    }

    // T09: 3 Concurrent XHR Noise + Secret Payload with Dynamic Nonce
    if (url.pathname === "/t09-network") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(htmlPage("T09 Network 3-XHR Interception", `
        <button id="sync-btn" type="button">Sync Telemetry</button>
        <span id="sync-msg">Idle</span>
        <script>
          document.getElementById("sync-btn").addEventListener("click", async () => {
            await Promise.all([
              fetch("/api/t09/noise-1"),
              fetch("/api/t09/secret-payload"),
              fetch("/api/t09/noise-2")
            ]);
            document.getElementById("sync-msg").textContent = "Synced";
          });
        </script>
      `));
      return;
    }
    if (url.pathname === "/api/t09/noise-1" || url.pathname === "/api/t09/noise-2") {
      res.writeHead(200, { "content-type": "application/json", "x-arena-role": "noise" });
      res.end(JSON.stringify({ decoy: "DECOY-9999", role: "noise" }));
      return;
    }
    if (url.pathname === "/api/t09/secret-payload") {
      res.writeHead(200, { "content-type": "application/json", "x-arena-role": "primary" });
      res.end(JSON.stringify({ secret: state.t09Secret, role: "primary", status: "ok" }));
      return;
    }
    if (url.pathname === "/api/t09/verify" && req.method === "POST") {
      const body = await readJsonBody(req);
      ledger.t09.capturedSecret = body.secret ?? null;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(ledger.t09));
      return;
    }

    // T10: Delayed Disabled + Covered Button
    if (url.pathname === "/t10-autowait") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(htmlPage("T10 Auto-Wait Delayed Unblock", `
        <div style="position:relative;width:220px;height:60px">
          <button id="deploy-btn" disabled style="width:100%;height:100%">Deploy Build</button>
          <div id="blocker" style="position:absolute;inset:0;background:rgba(0,0,0,0.2)">Loading</div>
        </div>
        <script>
          setTimeout(() => {
            document.getElementById("blocker").remove();
            document.getElementById("deploy-btn").disabled = false;
          }, 160);
          document.getElementById("deploy-btn").addEventListener("click", async () => {
            await fetch("/api/t10/click", { method: "POST" });
          });
        </script>
      `));
      return;
    }
    if (url.pathname === "/api/t10/click" && req.method === "POST") {
      ledger.t10.clickedAfterUnblock = true;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(ledger.t10));
      return;
    }

    // T11: React Fiber Source
    if (url.pathname === "/t11-source") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(htmlPage("T11 React Fiber Source", `
        <button id="pay-btn" type="button">Pay Now</button>
        <script>
          const btn = document.getElementById("pay-btn");
          function PayButton() {}
          PayButton.displayName = "PayButton";
          btn["__reactFiber$arena"] = {
            type: PayButton,
            memoizedProps: { amount: 199, currency: "USD" },
            _debugSource: { fileName: "src/components/PayButton.tsx", lineNumber: 88, columnNumber: 12 },
            return: null
          };
        </script>
      `));
      return;
    }
    if (url.pathname === "/api/t11/verify" && req.method === "POST") {
      const body = await readJsonBody(req);
      ledger.t11 = {
        componentName: body.componentName ?? null,
        lineNumber: Number(body.lineNumber || 0),
      };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(ledger.t11));
      return;
    }

    // T12: Recovery + Background Preservation
    if (url.pathname === "/t12-focus-recovery") {
      ledger.t12.retryAttempted += 1;
      if (url.searchParams.get("flaky") === "1" && ledger.t12.retryAttempted === 1) {
        res.writeHead(503, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "Transient warmup" }));
        return;
      }
      ledger.t12.recovered = true;
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(htmlPage("T12 Recovery", `<h1>Recovered Attempt ${ledger.t12.retryAttempted}</h1>`));
      return;
    }
    if (url.pathname === "/api/t12/complete" && req.method === "POST") {
      const body = await readJsonBody(req);
      if (body.focusStolen === true) ledger.t12.backgroundPreserved = false;
      ledger.t12.recovered = Boolean(body.recovered ?? ledger.t12.recovered);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(ledger.t12));
      return;
    }

    // T13: Kanban Drag-and-Drop (requires pointer trail into #sprint-dropzone)
    if (url.pathname === "/t13-drag") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(htmlPage("T13 Kanban Drag-and-Drop", `
        <h1>Backlog -> Sprint Drag-and-Drop</h1>
        <p>Drag Critical, Medium, then Low into Sprint Dropzone in order [Critical, Medium, Low].</p>
        <div id="backlog">
          <div id="card-critical" class="card" data-card="Critical" draggable="true">Critical</div>
          <div id="card-medium" class="card" data-card="Medium" draggable="true">Medium</div>
          <div id="card-low" class="card" data-card="Low" draggable="true">Low</div>
        </div>
        <div id="sprint-dropzone"><strong>Sprint Dropzone</strong><div id="dropped-list"></div></div>
        <button id="lock-sprint" type="button">Lock Sprint</button>
        <div id="t13-status"></div>
        <script>
          let pointerMoves = 0;
          let activeCard = null;
          const zone = document.getElementById("sprint-dropzone");
          const list = document.getElementById("dropped-list");
          document.querySelectorAll(".card").forEach((card) => {
            card.addEventListener("pointerdown", () => { activeCard = card; });
            card.addEventListener("mousedown", () => { activeCard = card; });
            card.addEventListener("dragstart", () => { activeCard = card; });
          });
          document.addEventListener("pointermove", () => { if (activeCard) pointerMoves += 1; });
          document.addEventListener("mousemove", () => { if (activeCard) pointerMoves += 1; });
          const commitDrop = (x, y) => {
            if (!activeCard) return;
            const r = zone.getBoundingClientRect();
            if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
              list.appendChild(activeCard);
            }
            activeCard = null;
          };
          document.addEventListener("pointerup", (e) => commitDrop(e.clientX, e.clientY));
          document.addEventListener("mouseup", (e) => commitDrop(e.clientX, e.clientY));
          zone.addEventListener("dragover", (e) => { e.preventDefault(); pointerMoves += 1; });
          zone.addEventListener("drop", (e) => {
            e.preventDefault();
            if (activeCard) { list.appendChild(activeCard); activeCard = null; }
          });
          document.getElementById("lock-sprint").addEventListener("click", async () => {
            const order = Array.from(list.querySelectorAll(".card")).map((c) => c.dataset.card);
            await fetch("/api/t13/submit", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ order, pointerMoves })
            });
            document.getElementById("t13-status").textContent = "locked:" + order.join(",");
          });
        </script>
      `));
      return;
    }
    if (url.pathname === "/api/t13/submit" && req.method === "POST") {
      const body = await readJsonBody(req);
      const order = Array.isArray(body.order) ? body.order : [];
      const pointerMoves = Number(body.pointerMoves || 0);
      ledger.t13 = {
        order,
        pointerMoves,
        submitted: order.join(",") === "Critical,Medium,Low" && pointerMoves >= 3,
      };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(ledger.t13));
      return;
    }

    // T14: Cascading Async Select + ContentEditable Rich Text + Confirm Dialog
    if (url.pathname === "/t14-richtext-cascade") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(htmlPage("T14 Async Cascade & ContentEditable", `
        <h1>Release Publish Cascade</h1>
        <p>Required release note token: <strong id="required-note">${state.t14NoteCode}</strong></p>
        <label>Region
          <select id="region">
            <option value="">--Select--</option>
            <option value="APAC">APAC</option>
            <option value="EMEA">EMEA</option>
          </select>
        </label>
        <label>Subregion
          <select id="subregion" disabled><option value="">--Wait--</option></select>
        </label>
        <div style="margin-top:12px">
          <div id="notes-editor" contenteditable="false" aria-label="Release Notes" role="textbox" style="min-height:48px;border:1px solid #444;padding:8px"></div>
        </div>
        <button id="publish-btn" type="button" disabled>Publish Release</button>
        <div id="t14-status"></div>
        <script>
          const reg = document.getElementById("region");
          const sub = document.getElementById("subregion");
          const ed = document.getElementById("notes-editor");
          const pub = document.getElementById("publish-btn");
          reg.addEventListener("change", async () => {
            sub.disabled = true;
            if (!reg.value) return;
            const r = await fetch("/api/t14/subregions?region=" + encodeURIComponent(reg.value));
            const opts = await r.json();
            sub.innerHTML = "<option value=''>--Choose--</option>" + opts.map((o) => "<option value='" + o + "'>" + o + "</option>").join("");
            sub.disabled = false;
          });
          sub.addEventListener("change", () => {
            const ready = sub.value === "Tokyo";
            ed.setAttribute("contenteditable", ready ? "true" : "false");
            pub.disabled = !ready;
          });
          pub.addEventListener("click", async () => {
            const confirmed = window.confirm("Publish " + reg.value + "/" + sub.value + "?");
            const noteText = (ed.innerText || ed.textContent || "").trim();
            await fetch("/api/t14/publish", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ region: reg.value, subregion: sub.value, noteText, confirmed })
            });
            document.getElementById("t14-status").textContent = confirmed ? "published" : "aborted";
          });
        </script>
      `));
      return;
    }
    if (url.pathname === "/api/t14/subregions") {
      const region = url.searchParams.get("region");
      setTimeout(() => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(region === "APAC" ? ["Singapore", "Tokyo", "Sydney"] : ["Berlin", "London"]));
      }, 100);
      return;
    }
    if (url.pathname === "/api/t14/publish" && req.method === "POST") {
      const body = await readJsonBody(req);
      ledger.t14 = {
        region: body.region ?? null,
        subregion: body.subregion ?? null,
        noteText: body.noteText ?? null,
        confirmed: body.confirmed === true,
        published: body.region === "APAC" && body.subregion === "Tokyo" && body.confirmed === true && String(body.noteText || "").includes(state.t14NoteCode),
      };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(ledger.t14));
      return;
    }

    // T15: 250-Row Noisy Enterprise Grid + Drawer XHR + Cross-Origin OriginB SLA Rates
    if (url.pathname === "/t15-grid") {
      const rowsHtml = state.t15Rows.map((r) => `
        <div class="grid-row" data-id="${r.id}" data-status="${r.status}" data-tier="${r.tier}" data-latency="${r.latencyMs}">
          <div class="cell-wrap"><span class="badge">${r.id}</span></div>
          <div class="cell-wrap"><span>${r.service}</span></div>
          <div class="cell-wrap"><span class="badge">${r.status}</span></div>
          <div class="cell-wrap"><span class="badge">${r.tier}</span></div>
          <div class="cell-wrap"><span>${r.latencyMs}ms</span></div>
          <div class="cell-wrap"><button type="button" class="inspect-btn" data-id="${r.id}">Inspect ${r.id}</button></div>
        </div>
      `).join("");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(htmlPage("T15 Enterprise Incident Grid", `
        <h1>Enterprise Incident Grid (250 rows)</h1>
        <p>Cross-origin SLA rates table: <a id="sla-link" href="${serverBOrigin}/t15-sla-matrix" target="_blank">${serverBOrigin}/t15-sla-matrix</a></p>
        <div id="filters">
          <label><input type="checkbox" id="f-failed" /> Failed only</label>
          <label><input type="checkbox" id="f-enterprise" /> Enterprise only</label>
          <label><input type="checkbox" id="f-slow" /> Slow (&gt;= 200ms)</label>
        </div>
        <aside id="drawer" style="padding:8px;margin:8px 0;border:1px solid #999">Drawer: select an incident</aside>
        <div id="grid-container">${rowsHtml}</div>
        <script>
          function applyFilters() {
            const f1 = document.getElementById("f-failed").checked;
            const f2 = document.getElementById("f-enterprise").checked;
            const f3 = document.getElementById("f-slow").checked;
            document.querySelectorAll(".grid-row").forEach((row) => {
              const show =
                (!f1 || row.dataset.status === "failed") &&
                (!f2 || row.dataset.tier === "enterprise") &&
                (!f3 || Number(row.dataset.latency) >= 200);
              row.style.display = show ? "flex" : "none";
            });
          }
          ["f-failed", "f-enterprise", "f-slow"].forEach((id) => document.getElementById(id).addEventListener("change", applyFilters));
          document.getElementById("grid-container").addEventListener("click", async (e) => {
            const btn = e.target.closest(".inspect-btn");
            if (!btn) return;
            const id = btn.dataset.id;
            const d = await (await fetch("/api/t15/incident/" + id)).json();
            document.getElementById("drawer").innerHTML = "<strong>" + d.id + "</strong> | Severity: <span class='sev'>" + d.severity + "</span> | Down: <span class='mins'>" + d.minutesDown + "</span> min";
          });
        </script>
      `));
      return;
    }
    if (url.pathname.startsWith("/api/t15/incident/")) {
      const id = url.pathname.split("/").pop();
      const inc = state.t15Incidents.get(id);
      if (!inc) {
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "Not found" }));
        return;
      }
      if (!ledger.t15.inspectedIds.includes(id)) ledger.t15.inspectedIds.push(id);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(inc));
      return;
    }
    if (url.pathname === "/api/t15/submit" && req.method === "POST") {
      const body = await readJsonBody(req);
      ledger.t15.matchingCount = Number(body.matchingCount || 0);
      ledger.t15.totalPenalty = Number(body.totalPenalty || 0);
      ledger.t15.submitted = ledger.t15.matchingCount === 4 && ledger.t15.totalPenalty === state.t15TotalPenalty;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(ledger.t15));
      return;
    }

    // T16: Re-rendering Ticker DOM + Popup Claim
    if (url.pathname === "/t16-realtime-popup") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(htmlPage("T16 Realtime Ticker & Popup", `
        <h1>Realtime Job Claim</h1>
        <div id="ticker-box"><span id="tick-state">queued</span></div>
        <script>
          let step = 0;
          const states = ["queued", "running", "ready"];
          const timer = setInterval(() => {
            step += 1;
            const box = document.getElementById("ticker-box");
            if (step < 3) {
              box.innerHTML = "<span id='tick-state'>" + states[step] + "</span> <button type='button' disabled>Wait...</button>";
            } else {
              clearInterval(timer);
              box.innerHTML = "<span id='tick-state'>ready</span> <a id='claim-popup-btn' href='/t16-popup' target='_blank'>Claim Bonus</a>";
            }
          }, 140);
        </script>
      `));
      return;
    }
    if (url.pathname === "/t16-popup") {
      ledger.t16.popupOpened = true;
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(htmlPage("T16 Claim Popup", `
        <h2>Bonus Claim Code</h2>
        <p id="claim-code">${state.t16ClaimCode}</p>
      `));
      return;
    }
    if (url.pathname === "/api/t16/submit" && req.method === "POST") {
      const body = await readJsonBody(req);
      ledger.t16.submittedCode = body.code ?? null;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(ledger.t16));
      return;
    }

    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(htmlPage("Arena Hub", `<h1>Competitive Arena Fixture (v5.1 Hardcore)</h1>`));
  });

  await Promise.all([
    new Promise((resolve) => serverA.listen(0, "127.0.0.1", resolve)),
    new Promise((resolve) => serverB.listen(0, "127.0.0.1", resolve)),
  ]);
  const addrA = serverA.address();
  const addrB = serverB.address();
  serverAOrigin = `http://127.0.0.1:${addrA.port}`;
  serverBOrigin = `http://127.0.0.1:${addrB.port}`;

  function verifyTask(taskId, submission) {
    switch (taskId) {
      case "T01":
        return { taskId, ok: Boolean(ledger.t01.authed && ledger.t01.tokenSeen) };
      case "T02": {
        const count = submission?.count ?? ledger.t02.count;
        const sum = submission?.sum ?? ledger.t02.sum;
        return { taskId, ok: Number(count) === 250 && Number(sum) === state.t02Sum };
      }
      case "T03":
        return { taskId, ok: Boolean(ledger.t03.submitted) };
      case "T04":
        return { taskId, ok: Boolean(ledger.t04.confirmed && ledger.t04.cvv === "742") };
      case "T05":
        return { taskId, ok: Boolean(ledger.t05.hoverOpened && ledger.t05.keyboardTriggered && ledger.t05.value === "Tokyo-JP-99") };
      case "T06":
        return { taskId, ok: Boolean(ledger.t06.dialogAccepted && ledger.t06.downloaded && ledger.t06.uploadedName) };
      case "T07":
        return { taskId, ok: Boolean(ledger.t07.compared && ledger.t07.winner === "beta") };
      case "T08":
        return { taskId, ok: (submission?.code ?? ledger.t08.targetCode) === "VIRT-147-OK" };
      case "T09":
        return { taskId, ok: (submission?.secret ?? ledger.t09.capturedSecret) === state.t09Secret };
      case "T10":
        return { taskId, ok: Boolean(ledger.t10.clickedAfterUnblock) };
      case "T11":
        return {
          taskId,
          ok: (submission?.componentName ?? ledger.t11.componentName) === "PayButton" &&
            Number(submission?.lineNumber ?? ledger.t11.lineNumber) === 88,
        };
      case "T12":
        return { taskId, ok: Boolean(ledger.t12.recovered && ledger.t12.backgroundPreserved) };
      case "T13":
        return { taskId, ok: Boolean(ledger.t13.submitted) };
      case "T14":
        return { taskId, ok: Boolean(ledger.t14.published) };
      case "T15": {
        const count = submission?.matchingCount ?? ledger.t15.matchingCount;
        const total = submission?.totalPenalty ?? ledger.t15.totalPenalty;
        return { taskId, ok: Number(count) === 4 && Number(total) === state.t15TotalPenalty };
      }
      case "T16": {
        const code = submission?.code ?? ledger.t16.submittedCode;
        return { taskId, ok: Boolean(ledger.t16.popupOpened && code === state.t16ClaimCode) };
      }
      default:
        return { taskId, ok: false, reason: `Unknown task: ${taskId}` };
    }
  }

  return {
    originA: serverAOrigin,
    originB: serverBOrigin,
    getLedger: () => structuredClone(ledger),
    getExpectedGroundTruth: () => ({
      seed: state.seed,
      t02Count: 250,
      t02Sum: state.t02Sum,
      t09Secret: state.t09Secret,
      t11Component: "PayButton",
      t11Line: 88,
      t14NoteCode: state.t14NoteCode,
      t15Count: 4,
      t15SlaRates: { ...state.slaRates },
      t15TotalPenalty: state.t15TotalPenalty,
      t16ClaimCode: state.t16ClaimCode,
    }),
    resetLedger,
    verifyTask,
    verifyAll() {
      const results = ARENA_TASK_IDS.map((id) => verifyTask(id));
      const passed = results.filter((r) => r.ok).length;
      return { passed, total: results.length, results };
    },
    async close() {
      await Promise.all([
        new Promise((resolve) => serverA.close(resolve)),
        new Promise((resolve) => serverB.close(resolve)),
      ]);
    },
  };
}
