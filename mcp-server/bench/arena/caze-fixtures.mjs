/**
 * Deterministic Dual-Origin CAZE Stress Gauntlet Fixture Server (C01–C08).
 *
 * Specifically targets multi-action compound batching & zero-error reliability:
 * - C01: 12-Field Dynamic Onboarding Wizard (cascading selects + checkboxes + submit)
 * - C02: Role-Polymorphic Enterprise Toolbar (radio, gridcell, menuitem, aria-label, cursor:pointer)
 * - C03: Toast (`role="alert"`) & Sticky-Header Ambush covering CTA
 * - C04: Ambiguous Exact-vs-Substring Controls ("Next" vs "Next month", "Save" vs "Save as Draft", hidden decoy)
 * - C05: Conditional Cookie Banner + Seeded Mid-Batch Modal Branch
 * - C06: 10-Row Bulk Table Edit & Async Save (`120ms`/row)
 * - C07: 4-Tab Parallel Gather -> Form Fill -> Submit
 * - C08: Nested Shadow DOM + Cross-Origin Iframe + Confirm Dialog
 */

import http from "node:http";

export const CAZE_TASK_IDS = ["C01", "C02", "C03", "C04", "C05", "C06", "C07", "C08"];

function mulberry32(seed) {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch {
        resolve({});
      }
    });
  });
}

function wrapHtml(title, body, extraCss = "") {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${title}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; margin: 24px; color: #111827; background: #f9fafb; }
    .card { background: #fff; border: 1px solid #e5e7eb; border-radius: 10px; padding: 18px; max-width: 780px; margin: 12px 0; }
    .row { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin: 10px 0; }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(200px, 1fr)); gap: 12px; }
    label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; font-weight: 600; }
    input, select, textarea { padding: 8px 10px; border: 1px solid #d1d5db; border-radius: 6px; font-size: 14px; }
    button, .btn { padding: 8px 14px; border-radius: 6px; border: 1px solid #1d4ed8; background: #2563eb; color: #fff; cursor: pointer; font-size: 14px; }
    .pill { padding: 7px 12px; border: 1px solid #d1d5db; border-radius: 999px; background: #fff; cursor: pointer; user-select: none; }
    .pill[aria-checked="true"], .pill.active { background: #dbeafe; border-color: #2563eb; color: #1e40af; }
    .ok { margin-top: 12px; padding: 10px; background: #ecfdf5; border: 1px solid #10b981; border-radius: 6px; color: #065f46; font-weight: 700; }
    .hidden { display: none; }
    ${extraCss}
  </style>
</head>
<body>${body}</body>
</html>`;
}

export async function startCazeFixtures(initialSeed = Date.now()) {
  let state = {};
  const resetLedger = (seed = Date.now()) => {
    const rng = mulberry32(Number(seed) || 123456);
    const tok = (p) => `${p}-${Math.floor(1000 + rng() * 9000)}`;
    state = {
      seed,
      c01Ok: false,
      c02Ok: false,
      c03Ok: false,
      c04Ok: false,
      c05BannerShown: rng() > 0.35,
      c05NeedsConfirmModal: rng() > 0.4,
      c05Pin: String(Math.floor(1000 + rng() * 8999)),
      c05Ok: false,
      c06Rows: Array.from({ length: 10 }, (_, i) => ({ id: i + 1, status: "pending", note: "", saved: false })),
      c07Tokens: {
        north: tok("N"),
        south: tok("S"),
        east: tok("E"),
        west: tok("W"),
      },
      c07Ok: false,
      c08Code: tok("SHD"),
      c08Ok: false,
    };
  };
  resetLedger(initialSeed);

  let originA = "";
  let originB = "";

  const serverA = http.createServer(async (req, res) => {
    const u = new URL(req.url, originA);
    const p = u.pathname;

    if (p === "/c01-wizard") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(wrapHtml("C01 Onboarding Wizard", `
        <div class="card">
          <h1>Workspace Onboarding</h1>
          <form id="wizard" class="grid">
            <label>Full Name <input id="full_name" name="fullName" placeholder="Nguyen An" /></label>
            <label>Work Email <input id="work_email" name="workEmail" placeholder="an@acme.io" /></label>
            <label>Company <input id="company" name="company" placeholder="Acme Corp" /></label>
            <label>Role Title <input id="role_title" name="roleTitle" placeholder="Staff Engineer" /></label>
            <label>Department <select id="dept" name="dept"><option value="">--Select--</option><option value="eng">Engineering</option><option value="ops">Operations</option></select></label>
            <label>Team Pod <select id="pod" name="pod" disabled><option value="">--Pick Dept First--</option></select></label>
            <label>Seats <input id="seats" name="seats" type="number" placeholder="12" /></label>
            <label>Billing City <input id="city" name="city" placeholder="Ho Chi Minh" /></label>
            <label>Postal Code <input id="zip" name="zip" placeholder="70000" /></label>
            <label>Budget Code <input id="budget" name="budget" placeholder="BG-2026" /></label>
            <label style="grid-column:span 2;flex-direction:row;align-items:center;"><input id="agree_tos" type="checkbox" /> Accept Enterprise Terms</label>
            <label style="grid-column:span 2;flex-direction:row;align-items:center;"><input id="enable_sso" type="checkbox" /> Enforce SAML SSO</label>
          </form>
          <div class="row"><button id="submit_wizard" type="button">Launch Workspace</button></div>
          <div id="status"></div>
        </div>
        <script>
          const dept = document.getElementById("dept");
          const pod = document.getElementById("pod");
          dept.addEventListener("change", () => {
            pod.innerHTML = '<option value="">--Select--</option>';
            if (dept.value === "eng") {
              pod.disabled = false;
              ["Platform Core", "Runtime Infra"].forEach((x) => {
                const o = document.createElement("option"); o.value = x; o.textContent = x; pod.appendChild(o);
              });
            }
          });
          document.getElementById("submit_wizard").addEventListener("click", async () => {
            const payload = {
              fullName: document.getElementById("full_name").value.trim(),
              workEmail: document.getElementById("work_email").value.trim(),
              company: document.getElementById("company").value.trim(),
              roleTitle: document.getElementById("role_title").value.trim(),
              dept: dept.value,
              pod: pod.value,
              seats: Number(document.getElementById("seats").value),
              city: document.getElementById("city").value.trim(),
              zip: document.getElementById("zip").value.trim(),
              budget: document.getElementById("budget").value.trim(),
              tos: document.getElementById("agree_tos").checked,
              sso: document.getElementById("enable_sso").checked,
            };
            const r = await fetch("/api/c01/submit", { method: "POST", body: JSON.stringify(payload) }).then((x) => x.json());
            document.getElementById("status").innerHTML = r.ok ? '<div class="ok">WIZARD_DONE</div>' : ('ERR:' + r.reason);
          });
        </script>
      `));
      return;
    }

    if (p === "/api/c01/submit" && req.method === "POST") {
      const b = await readJsonBody(req);
      const ok = b.fullName === "Linh Tran" && b.workEmail === "linh@nova.dev" && b.company === "Nova Labs" &&
        b.roleTitle === "Tech Lead" && b.dept === "eng" && b.pod === "Runtime Infra" &&
        b.seats === 25 && b.city === "Danang" && b.zip === "550000" && b.budget === "CAP-99" && b.tos === true && b.sso === true;
      if (ok) state.c01Ok = true;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok, reason: ok ? "" : "field_mismatch" }));
      return;
    }

    if (p === "/c02-toolbar") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(wrapHtml("C02 Role-Polymorphic Controls", `
        <div class="card">
          <h1>Schedule & Payment Dispatch</h1>
          <div class="row">
            <span>Billing Plan:</span>
            <div class="pill" role="radio" tabindex="0" aria-checked="false" data-pick="plan" data-val="Annual 2026">Annual 2026</div>
            <div class="pill" role="radio" tabindex="0" aria-checked="false" data-pick="plan" data-val="Monthly">Monthly</div>
          </div>
          <div class="row">
            <span>Priority Tier:</span>
            <div class="pill" role="menuitem" tabindex="0" data-pick="tier" data-val="Platinum SLA">Platinum SLA</div>
            <div class="pill" role="menuitem" tabindex="0" data-pick="tier" data-val="Standard">Standard</div>
          </div>
          <div class="row">
            <span>Dispatch Day:</span>
            <div class="pill" role="gridcell" tabindex="0" data-pick="day" data-val="18">18</div>
            <div class="pill" role="gridcell" tabindex="0" data-pick="day" data-val="22">22</div>
          </div>
          <div class="row">
            <span>Timezone Mode:</span>
            <span class="pill" aria-label="Edit dispatch timezone" tabindex="0" data-pick="tz" data-val="UTC+7">🕒</span>
          </div>
          <div class="row">
            <div class="pill" style="cursor:pointer" data-pick="pay" data-val="Corporate Card">Corporate Card</div>
          </div>
          <div class="row"><button id="commit_c02" type="button">Commit Dispatch</button></div>
          <div id="c02_status"></div>
        </div>
        <script>
          const picked = { plan: "", tier: "", day: "", tz: "", pay: "" };
          document.querySelectorAll("[data-pick]").forEach((el) => {
            el.addEventListener("click", () => {
              const k = el.dataset.pick;
              document.querySelectorAll('[data-pick="' + k + '"]').forEach((x) => {
                x.classList.remove("active");
                if (x.hasAttribute("aria-checked")) x.setAttribute("aria-checked", "false");
              });
              el.classList.add("active");
              if (el.hasAttribute("aria-checked")) el.setAttribute("aria-checked", "true");
              picked[k] = el.dataset.val;
            });
          });
          document.getElementById("commit_c02").addEventListener("click", async () => {
            const r = await fetch("/api/c02/submit", { method: "POST", body: JSON.stringify(picked) }).then((x) => x.json());
            document.getElementById("c02_status").innerHTML = r.ok ? '<div class="ok">DISPATCH_CONFIRMED</div>' : "INVALID";
          });
        </script>
      `));
      return;
    }

    if (p === "/api/c02/submit" && req.method === "POST") {
      const b = await readJsonBody(req);
      const ok = b.plan === "Annual 2026" && b.tier === "Platinum SLA" && b.day === "22" && b.tz === "UTC+7" && b.pay === "Corporate Card";
      if (ok) state.c02Ok = true;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok }));
      return;
    }

    if (p === "/c03-toast-header") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(wrapHtml("C03 Toast & Sticky Header Ambush", `
        <header id="sticky_hdr" style="position:fixed;top:0;left:0;right:0;height:64px;background:#111827;color:#fff;display:flex;align-items:center;padding:0 20px;z-index:900;">
          Sticky Top Bar
        </header>
        <div id="toast" role="alert" style="position:fixed;bottom:14px;left:24px;width:460px;height:68px;background:#fef3c7;border:2px solid #f59e0b;border-radius:8px;padding:12px;z-index:950;">
          Snackbar Alert: Background sync active
        </div>
        <div style="height:240px;"></div>
        <div class="card">
          <h1>Final Release Approval</h1>
          <label>Release Tag <input id="rel_tag" placeholder="v5.1.0" /></label>
          <div style="height:320px;"></div>
          <button id="approve_btn" type="button" style="position:relative;">Approve Production Release</button>
          <div id="c03_out"></div>
        </div>
        <div style="height:500px;"></div>
        <script>
          // Align the Approve button near viewport bottom so initially toast or fixed header covers it until scrolled cleanly to center.
          const btn = document.getElementById("approve_btn");
          window.addEventListener("load", () => {
            const top = btn.getBoundingClientRect().top + window.scrollY - window.innerHeight + 52;
            window.scrollTo(0, Math.max(0, top));
          });
          btn.addEventListener("click", async () => {
            const tag = document.getElementById("rel_tag").value.trim();
            const r = await fetch("/api/c03/submit", { method: "POST", body: JSON.stringify({ tag }) }).then((x) => x.json());
            document.getElementById("c03_out").innerHTML = r.ok ? '<div class="ok">RELEASE_APPROVED</div>' : "MISSING_TAG";
          });
        </script>
      `));
      return;
    }

    if (p === "/api/c03/submit" && req.method === "POST") {
      const b = await readJsonBody(req);
      const ok = b.tag === "v5.1.0";
      if (ok) state.c03Ok = true;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok }));
      return;
    }

    if (p === "/c04-ambiguous") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(wrapHtml("C04 Exact vs Substring Controls", `
        <div class="card">
          <h1>Invoice Signoff</h1>
          <div class="row">
            <button type="button" style="display:none" id="hidden_next">Next</button>
            <button type="button" id="next_month" onclick="window._wrongNext=true">Next month</button>
            <button type="button" id="exact_next" onclick="document.getElementById('step2').classList.remove('hidden')">Next</button>
          </div>
          <div id="step2" class="hidden">
            <label>Invoice Code <input id="inv_code" placeholder="INV-808" /></label>
            <div class="row">
              <button type="button" id="save_draft">Save as Draft</button>
              <button type="button" id="save_exact">Save</button>
            </div>
          </div>
          <div id="c04_out"></div>
        </div>
        <script>
          document.getElementById("save_exact").addEventListener("click", async () => {
            const code = document.getElementById("inv_code").value.trim();
            const r = await fetch("/api/c04/submit", { method: "POST", body: JSON.stringify({ code, wrongNext: !!window._wrongNext }) }).then((x) => x.json());
            document.getElementById("c04_out").innerHTML = r.ok ? '<div class="ok">EXACT_SAVED</div>' : "FAIL";
          });
        </script>
      `));
      return;
    }

    if (p === "/api/c04/submit" && req.method === "POST") {
      const b = await readJsonBody(req);
      const ok = b.code === "INV-808" && !b.wrongNext;
      if (ok) state.c04Ok = true;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok }));
      return;
    }

    if (p === "/c05-conditional") {
      const bannerHtml = state.c05BannerShown
        ? `<div id="cookie_banner" style="padding:12px;background:#e0e7ff;border:1px solid #6366f1;margin-bottom:10px;">
            <span>Analytics Notice: optional banner.</span>
            <button type="button" id="dismiss_banner" onclick="this.parentElement.remove()">Dismiss Banner</button>
           </div>`
        : "";
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(wrapHtml("C05 Conditional Banner & Modal", `
        <div class="card">
          ${bannerHtml}
          <h1>Deployment Gate</h1>
          <label>Target Cluster <input id="cluster" placeholder="ap-southeast-1" /></label>
          <div class="row"><button type="button" id="deploy_start">Verify & Deploy</button></div>
          <div id="confirm_modal" role="dialog" class="hidden" style="padding:14px;border:2px solid #dc2626;background:#fff;margin-top:10px;">
            <p>Secondary PIN required: <strong id="modal_pin">${state.c05Pin}</strong></p>
            <label>Enter Modal PIN <input id="pin_input" /></label>
            <button type="button" id="modal_confirm">Confirm Modal Deploy</button>
          </div>
          <div id="c05_out"></div>
        </div>
        <script>
          const needsModal = ${JSON.stringify(state.c05NeedsConfirmModal)};
          document.getElementById("deploy_start").addEventListener("click", async () => {
            const cluster = document.getElementById("cluster").value.trim();
            if (!cluster) return;
            if (needsModal) {
              document.getElementById("confirm_modal").classList.remove("hidden");
              return;
            }
            const r = await fetch("/api/c05/submit", { method: "POST", body: JSON.stringify({ cluster, pin: "" }) }).then((x) => x.json());
            document.getElementById("c05_out").innerHTML = r.ok ? '<div class="ok">GATE_DEPLOYED</div>' : "ERR";
          });
          document.getElementById("modal_confirm").addEventListener("click", async () => {
            const cluster = document.getElementById("cluster").value.trim();
            const pin = document.getElementById("pin_input").value.trim();
            const r = await fetch("/api/c05/submit", { method: "POST", body: JSON.stringify({ cluster, pin }) }).then((x) => x.json());
            document.getElementById("c05_out").innerHTML = r.ok ? '<div class="ok">GATE_DEPLOYED</div>' : "ERR";
          });
        </script>
      `));
      return;
    }

    if (p === "/api/c05/submit" && req.method === "POST") {
      const b = await readJsonBody(req);
      const pinOk = !state.c05NeedsConfirmModal || b.pin === state.c05Pin;
      const ok = b.cluster === "prod-edge-01" && pinOk;
      if (ok) state.c05Ok = true;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok }));
      return;
    }

    if (p === "/c06-bulk-table") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      const rowsHtml = state.c06Rows.map((r) => `
        <tr data-row="${r.id}">
          <td>#${r.id}</td>
          <td><select class="row-status" data-id="${r.id}"><option value="pending">pending</option><option value="approved">approved</option></select></td>
          <td><input class="row-note" data-id="${r.id}" placeholder="OK-${r.id}" /></td>
          <td><button type="button" class="save-row" data-id="${r.id}">Save Row ${r.id}</button></td>
          <td class="row-state" data-id="${r.id}">pending</td>
        </tr>
      `).join("");
      res.end(wrapHtml("C06 10-Row Bulk Table Edit", `
        <div class="card">
          <h1>Batch Audit Table (10 Rows)</h1>
          <table><thead><tr><th>ID</th><th>Status</th><th>Note</th><th>Action</th><th>Saved</th></tr></thead><tbody>${rowsHtml}</tbody></table>
          <div id="c06_out"></div>
        </div>
        <script>
          document.querySelectorAll(".save-row").forEach((btn) => {
            btn.addEventListener("click", async () => {
              const id = Number(btn.dataset.id);
              const status = document.querySelector('.row-status[data-id="' + id + '"]').value;
              const note = document.querySelector('.row-note[data-id="' + id + '"]').value.trim();
              const res = await fetch("/api/c06/save-row", { method: "POST", body: JSON.stringify({ id, status, note }) }).then((x) => x.json());
              document.querySelector('.row-state[data-id="' + id + '"]').textContent = res.saved ? "saved" : "err";
              if (res.allDone) document.getElementById("c06_out").innerHTML = '<div class="ok">BULK_10_SAVED</div>';
            });
          });
        </script>
      `));
      return;
    }

    if (p === "/api/c06/save-row" && req.method === "POST") {
      const b = await readJsonBody(req);
      await new Promise((r) => setTimeout(r, 80));
      const row = state.c06Rows.find((r) => r.id === Number(b.id));
      if (row && b.status === "approved" && b.note === `OK-${row.id}`) {
        row.status = "approved";
        row.note = b.note;
        row.saved = true;
      }
      const allDone = state.c06Rows.every((r) => r.saved);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ saved: Boolean(row?.saved), allDone }));
      return;
    }

    if (p === "/c07-hub") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(wrapHtml("C07 4-Tab Parallel Gather", `
        <div class="card">
          <h1>Shard Coordinator</h1>
          <ul>
            <li><a href="${originA}/c07-shard/north">North Shard</a></li>
            <li><a href="${originA}/c07-shard/south">South Shard</a></li>
            <li><a href="${originA}/c07-shard/east">East Shard</a></li>
            <li><a href="${originA}/c07-shard/west">West Shard</a></li>
          </ul>
          <div class="grid">
            <label>North Token <input id="in_north" /></label>
            <label>South Token <input id="in_south" /></label>
            <label>East Token <input id="in_east" /></label>
            <label>West Token <input id="in_west" /></label>
          </div>
          <div class="row"><button type="button" id="sync_shards">Merge 4 Shards</button></div>
          <div id="c07_out"></div>
        </div>
        <script>
          document.getElementById("sync_shards").addEventListener("click", async () => {
            const payload = {
              north: document.getElementById("in_north").value.trim(),
              south: document.getElementById("in_south").value.trim(),
              east: document.getElementById("in_east").value.trim(),
              west: document.getElementById("in_west").value.trim(),
            };
            const r = await fetch("/api/c07/submit", { method: "POST", body: JSON.stringify(payload) }).then((x) => x.json());
            document.getElementById("c07_out").innerHTML = r.ok ? '<div class="ok">SHARDS_MERGED</div>' : "BAD_TOKENS";
          });
        </script>
      `));
      return;
    }

    if (p.startsWith("/c07-shard/")) {
      const shard = p.split("/").pop();
      const tok = state.c07Tokens[shard] || "MISSING";
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(wrapHtml(`Shard ${shard}`, `<div class="card"><h2>Shard ${shard}</h2><p>Token: <strong id="shard_token">${tok}</strong></p></div>`));
      return;
    }

    if (p === "/api/c07/submit" && req.method === "POST") {
      const b = await readJsonBody(req);
      const t = state.c07Tokens;
      const ok = b.north === t.north && b.south === t.south && b.east === t.east && b.west === t.west;
      if (ok) state.c07Ok = true;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok }));
      return;
    }

    if (p === "/c08-shadow-iframe") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(wrapHtml("C08 Shadow + Cross-Origin Iframe + Confirm", `
        <div class="card">
          <h1>Vault Chain</h1>
          <outer-vault></outer-vault>
          <div id="c08_frame_host"></div>
          <div class="row"><button type="button" id="finalize_chain">Finalize Vault Chain</button></div>
          <div id="c08_out"></div>
        </div>
        <script>
          class OuterVault extends HTMLElement {
            connectedCallback() {
              const s = this.attachShadow({ mode: "open" });
              s.innerHTML = '<div><button id="reveal_btn" type="button">Reveal Vault Key</button><p id="key_box" style="display:none;">Key: <strong>${state.c08Code}</strong></p></div>';
              s.getElementById("reveal_btn").addEventListener("click", () => {
                s.getElementById("key_box").style.display = "block";
              });
            }
          }
          customElements.define("outer-vault", OuterVault);
          const ifr = document.createElement("iframe");
          ifr.id = "xorigin_signer";
          ifr.src = ${JSON.stringify(`${originB}/c08-frame`)};
          ifr.style.cssText = "width:100%;height:140px;border:1px solid #cbd5e1;margin-top:10px;";
          document.getElementById("c08_frame_host").appendChild(ifr);

          window.addEventListener("message", (ev) => {
            if (ev.data?.type === "C08_SIGNED") window._c08Signed = true;
          });
          document.getElementById("finalize_chain").addEventListener("click", async () => {
            const ans = window.confirm("Confirm finalize vault chain?");
            if (!ans) return;
            const r = await fetch("/api/c08/submit", { method: "POST", body: JSON.stringify({ signed: !!window._c08Signed }) }).then((x) => x.json());
            document.getElementById("c08_out").innerHTML = r.ok ? '<div class="ok">CHAIN_VERIFIED</div>' : "NOT_SIGNED";
          });
        </script>
      `));
      return;
    }

    if (p === "/api/c08/submit" && req.method === "POST") {
      const b = await readJsonBody(req);
      if (b.signed) state.c08Ok = true;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: Boolean(b.signed) }));
      return;
    }

    res.writeHead(404);
    res.end("Not Found");
  });

  const serverB = http.createServer((req, res) => {
    const u = new URL(req.url, originB);
    if (u.pathname === "/c08-frame") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><body style="font-family:sans-serif;padding:10px;">
        <label>Signer Key <input id="signer_key" placeholder="SHD-XXXX" /></label>
        <button type="button" id="sign_btn">Sign Frame</button>
        <div id="f_status"></div>
        <script>
          document.getElementById("sign_btn").addEventListener("click", () => {
            const v = document.getElementById("signer_key").value.trim();
            if (v === ${JSON.stringify(state.c08Code)}) {
              document.getElementById("f_status").textContent = "FRAME_SIGNED:" + v;
              window.parent.postMessage({ type: "C08_SIGNED", code: v }, "*");
            }
          });
        </script>
      </body></html>`);
      return;
    }
    res.writeHead(404);
    res.end("Not Found");
  });

  await Promise.all([
    new Promise((r) => serverA.listen(0, "127.0.0.1", r)),
    new Promise((r) => serverB.listen(0, "127.0.0.1", r)),
  ]);
  originA = `http://127.0.0.1:${serverA.address().port}`;
  originB = `http://127.0.0.1:${serverB.address().port}`;

  return {
    originA,
    originB,
    resetLedger,
    getStateSnapshot: () => ({ ...state }),
    verifyTask(taskId) {
      switch (taskId) {
        case "C01": return { ok: Boolean(state.c01Ok) };
        case "C02": return { ok: Boolean(state.c02Ok) };
        case "C03": return { ok: Boolean(state.c03Ok) };
        case "C04": return { ok: Boolean(state.c04Ok) };
        case "C05": return { ok: Boolean(state.c05Ok) };
        case "C06": return { ok: state.c06Rows.every((r) => r.saved) };
        case "C07": return { ok: Boolean(state.c07Ok) };
        case "C08": return { ok: Boolean(state.c08Ok) };
        default: return { ok: false };
      }
    },
    async close() {
      await Promise.all([
        new Promise((r) => serverA.close(r)),
        new Promise((r) => serverB.close(r)),
      ]);
    },
  };
}

export function buildCazeTaskPrompt(taskId, { originA }) {
  switch (taskId) {
    case "C01":
      return `Open ${originA}/c01-wizard. Fill all fields in 1 batch: Full Name="Linh Tran", Work Email="linh@nova.dev", Company="Nova Labs", Role Title="Tech Lead", Department="eng" ("Engineering"), then Team Pod="Runtime Infra", Seats="25", Billing City="Danang", Postal Code="550000", Budget Code="CAP-99", check both "Accept Enterprise Terms" and "Enforce SAML SSO", click "Launch Workspace", and wait for WIZARD_DONE.`;
    case "C02":
      return `Open ${originA}/c02-toolbar. Select "Annual 2026", "Platinum SLA", "22", "Edit dispatch timezone", "Corporate Card", then click "Commit Dispatch" until DISPATCH_CONFIRMED renders.`;
    case "C03":
      return `Open ${originA}/c03-toast-header. Fill Release Tag="v5.1.0", then click "Approve Production Release" (do not get blocked by fixed header or bottom alert toast) until RELEASE_APPROVED appears.`;
    case "C04":
      return `Open ${originA}/c04-ambiguous. Click the exact button "Next" (NOT "Next month" and NOT hidden buttons), enter Invoice Code="INV-808", click the exact button "Save" (NOT "Save as Draft"), and wait for EXACT_SAVED.`;
    case "C05":
      return `Open ${originA}/c05-conditional. If an optional "Dismiss Banner" button is visible, dismiss it first (skip cleanly if absent). Enter Target Cluster="prod-edge-01" and click "Verify & Deploy". If a confirmation modal opens with a PIN, read the PIN, enter it into Modal PIN, and click "Confirm Modal Deploy". Wait until GATE_DEPLOYED renders.`;
    case "C06":
      return `Open ${originA}/c06-bulk-table. For all 10 rows (#1..#10), set Status to "approved", set Note to "OK-<rowId>" (e.g. "OK-1".."OK-10"), and click "Save Row <id>" for each row until BULK_10_SAVED appears.`;
    case "C07":
      return `Open ${originA}/c07-hub. Collect the tokens from all 4 shard links (North, South, East, West — prefer parallel tabs), fill North/South/East/West Token inputs on the hub, click "Merge 4 Shards", and wait for SHARDS_MERGED.`;
    case "C08":
      return `Open ${originA}/c08-shadow-iframe. Click "Reveal Vault Key" inside the Shadow DOM <outer-vault>, read the revealed key, enter it into Signer Key inside iframe#xorigin_signer and click "Sign Frame", then accept the confirmation dialog triggered by clicking "Finalize Vault Chain" until CHAIN_VERIFIED appears.`;
    default:
      return `Complete ${taskId} on ${originA}`;
  }
}
