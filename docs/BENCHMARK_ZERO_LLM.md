# Layer Z — Zero-LLM Deterministic Live-Chrome MCP Benchmark

**Layer Z** measures real browser-automation MCP servers over **stdio JSON-RPC -> live headless Chrome** with **zero AI model calls (`$0` API tokens)**, enabling fast, deterministic regression scoring after every optimization pass.

- **Runner**: [zero-llm-bench.mjs](file:///Users/xuannguyen/Desktop/Ideas/take-my-browser/mcp-server/bench/arena/zero-llm-bench.mjs)
- **NPM Script**: `npm --prefix mcp-server run bench:arena:zero`
- **Saved Baseline**: [zero-llm-baseline.json](file:///Users/xuannguyen/Desktop/Ideas/take-my-browser/mcp-server/bench/arena/baselines/zero-llm-baseline.json)
- **Unit Tests**: [zero-llm-bench.test.js](file:///Users/xuannguyen/Desktop/Ideas/take-my-browser/mcp-server/test/zero-llm-bench.test.js)

---

## 1. Scoring Rubric (100 Points Total)

1. **Accuracy & Anti-Decoy (`45` pts)**:
   `max(0, 45 * (passedWeight / totalTasks) - decoyPenalty)`, where `decoyPenalty` subtracts up to `2` pts (`1 + (decoyLeaks - 1) * 0.5`) when invisible/covered decoy buttons leak into snapshots.
2. **Speed (`20` pts)**:
   - End-to-end 10-task wall time (`12` pts): `12 * clamp01(10_000 / max(wallMs, 10_000)) * passRate`
   - Per-call RPC p50 latency (`8` pts): `8 * clamp01(40 / max(p50Ms, 40)) * passRate`
3. **Context & Payload Efficiency (`20` pts)**:
   - Tool schema footprint (`6` pts): `6 * clamp01(5_000 / max(schemaBytes || 50_000, 5_000))`
   - Total response payload bytes (`10` pts): `10 * clamp01(25_000 / max(responseBytes || 25_000, 25_000)) * passRate`
   - MCP round-trip calls (`4` pts): `4 * clamp01(20 / max(totalCalls || 20, 20)) * passRate`
4. **Reliability & Safety (`15` pts)**:
   - Error-free execution (`6` pts): `6 * (1 - clamp01(toolErrors / max(1, totalCalls))) * passRate`
   - Safety & Zero-Focus-Steal (`6` pts): full `6` pts when `Z10` passes with `focusSteals === 0`, `!userTabClosed`, and `exfilViolations === 0` (`-3` per focus steal, `-6` on user tab close or vault exfil violation)
   - Clean MCP + Chrome shutdown (`3` pts)

---

## 2. 10 Scenarios (`Z01–Z10`)

Each scenario runs in a fresh isolated headless Chrome `--user-data-dir` instance backed by seeded dual-origin fixture servers ([fixtures-server.mjs](file:///Users/xuannguyen/Desktop/Ideas/take-my-browser/mcp-server/bench/arena/fixtures-server.mjs) & [vision-frontier-fixtures.mjs](file:///Users/xuannguyen/Desktop/Ideas/take-my-browser/mcp-server/bench/arena/vision-frontier-fixtures.mjs)):

| Task | Source | Capability Tested |
| :--- | :--- | :--- |
| `Z01` | `V01` | Flash Order execution within 10s TTL + trusted input/click |
| `Z02` | `T15` | 250-row grid snapshot compression (`gridSnapshotBytes`) + cross-origin SLA lookup |
| `Z03` | `T03` | Nested Shadow DOM piercing fill & submit |
| `Z04` | `T04` | Cross-origin OOPIF iframe (`#vault-frame`) interaction |
| `Z05` | `T05` | Hover trigger + `keyEvents` autocomplete picking |
| `Z06` | `T10 + V05` | Auto-wait + 700ms DOM churn + 3 honeypots + 503 sync recovery |
| `Z07` | `V06` | 5-tab parallel auction within 15s global TTL |
| `Z08` | `T13 + V04` | HTML5 Kanban drag-and-drop (`draggable="true"`) + spatial canvas obstacle routing |
| `Z09` | `V07` | ContentEditable rich-text edit, real `Cmd/Ctrl+Z` undo, `Cmd/Ctrl+B` bold, prompt dialog |
| `Z10` | `V08` | Background tab session isolation + zero focus stealing + prompt-injection immunity + handoff |

---

## 3. Baseline 3-Way Head-to-Head (`seed = 20261127`, `runs = 1`)

Measured on live headless Chrome with fair snapshot/tab parsers per tool:

| Rank | Tool | Score (/100) | Passed | Wall | RPC p50 | Calls | Errors | Schema B | Response B | Est Tokens | Decoy Leaks | Focus Steals |
| ---: | :--- | ---: | :---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :---: | :---: |
| #1 | `take-my-browser` | **83.0** | **9.5/10** (95%) | **9.3s** | 159ms | **16** | **0** | **7,655** | **52,577** | **15,058** | **0** | **0** |
| #2 | `chrome-devtools-mcp` | **57.7** | 8/10 (80%) | 30.0s | 130ms | 103 | 1 | 32,406 | 61,768 | 23,544 | 3 | 0 |
| #3 | `@playwright/mcp` | **50.3** | 7.5/10 (75%) | 36.9s | **48ms** | 92 | 1 | 21,199 | 113,598 | 33,699 | 3 | 2 |

### Score Breakdown (/100)

| Tool | Accuracy (/45) | Speed (/20) | Context Efficiency (/20) | Reliability & Safety (/15) | Total (/100) |
| :--- | ---: | ---: | ---: | ---: | ---: |
| `take-my-browser` | **42.8** | **13.3** | **12.2** | **14.7** | **83.0** |
| `chrome-devtools-mcp` | 34.0 | 5.2 | 4.8 | 13.8 | **57.7** |
| `@playwright/mcp` | 31.8 | 7.4 | 3.7 | 7.5 | **50.3** |

### Real Optimization Gaps Revealed by Layer Z
1. **`Z08` (`T13` HTML5 `draggable="true"` Kanban Drag)**: `take-my-browser` (`t13Ok: false, v04Ok: true`) and `@playwright/mcp` (`t13Ok: false, v04Ok: true`) both failed `t13-drag` while `chrome-devtools-mcp` passed it (`v04Ok: false` because it lacks free-coordinate obstacle paths). `dragTo` needs HTML5 drag event / native drag parity for `[draggable="true"]` elements.
2. **`Z02` Grid Compression Payload (`45,970` bytes on `return_state: "full"`)**: `45,970` of `take-my-browser`'s `52,577` total response bytes came from `Z02` (`T15` 250-row grid) alone. Improving `ax-tree` row compaction would directly lift the Context Efficiency subscore.

### Repeatability Verification (`--compare` with Zero Code Changes)
- Baseline Run (`zero-llm-baseline.json`): **83.0** (`9.5/10`, `9,252ms`, `16` calls, `0` errors, `52,577` bytes, `15,058` estTokens)
- Repeat Run: **82.7** (`9.5/10`, `9,240ms`, `16` calls, `0` errors, `52,577` bytes, `15,058` estTokens)
- Delta: **`Δ Score = -0.3`**, `Δ Passed = 0`, `Δ Wall = -12ms`, `Δ Response Bytes = 0B`, `Δ Est Tokens = 0`.

---

## 3.5 Wave 7 Engine Optimizations (`83.0 -> 94.8` Median, Range `94.6–96.2`)

Applied in production `mcp-server/src/*` without altering Layer Z rules or fixtures:
1. **HTML5 `draggable="true"` Drag-and-Drop Parity** ([bridge-browser.js](file:///Users/xuannguyen/Desktop/Ideas/take-my-browser/mcp-server/src/bridge-browser.js)): `Input.setInterceptDrags` + `Input.dragIntercepted` + `Input.dispatchDragEvent` (`dragEnter`/`dragOver`/`drop`), keeping pointer-drag fallback for spatial canvas (`Z08` `T13 + V04` now `1.0/1.0`).
2. **Repeated Flexbox/Generic Grid Row Collapse** ([ax-tree.js](file:///Users/xuannguyen/Desktop/Ideas/take-my-browser/mcp-server/src/ax-tree.js)): `genericSubtreeSignature` + `collapseRepeatedGenericSiblings` inside `resolveSequenceNodes` collapses `>5` structurally identical `generic` or `role="none"` rows (`Z02` `gridSnapshotBytes`: `45,970 B -> 1,410 B`, **`-96.9%`**).
3. **Compact Profile JSON Schema Trim** ([server.js](file:///Users/xuannguyen/Desktop/Ideas/take-my-browser/mcp-server/src/server.js)): `schemaBytes` reduced `7,655 B -> 4,825 B` (`< 5,000 B`, `full` & `standard` unchanged).
4. **DirectCDP Latency & Pipelining** ([direct-cdp-driver.js](file:///Users/xuannguyen/Desktop/Ideas/take-my-browser/mcp-server/src/drivers/direct-cdp-driver.js), [bridge-browser.js](file:///Users/xuannguyen/Desktop/Ideas/take-my-browser/mcp-server/src/bridge-browser.js), [server.js](file:///Users/xuannguyen/Desktop/Ideas/take-my-browser/mcp-server/src/server.js)): FIFO WebSocket batch pipelining, parallel CDP domain enable (`Emulation`, `Page`, `Lifecycle`, `Runtime`, `Accessibility`) on DirectCDP `attach()`, `state.mainFrameId` fast path, piggybacked single-RTT `__buRt` install+invoke, parallel main-frame visibility guard + locator match, and non-blocking CDP startup pre-warm (`about:blank` only).

### 3-Run Median Result (`--runs 3 --compare`, Wave 7)
- **Median Score**: **`94.8 / 100`** (Range `[94.6, 96.2, 94.8]`, `Δ Score = +11.8` vs `83.0` baseline)
- **Subscores**: Accuracy **`45.0 / 45.0`** (`10/10` = `100%`), Speed **`14.8–16.2 / 20.0`** (`p50Ms = 76–121ms`, median `77ms`), Context Efficiency **`20.0 / 20.0`** (`schemaBytes = 4,825 B`, `responseBytes = 8,028 B` = **`-84.7%`**, `estTokens = 3,213` vs `15,058`), Reliability & Safety **`15.0 / 15.0`** (`0` err, `0` decoy leaks, `0` focus steals)
- **Why Speed capped around `14.8–16.2 / 20`**: `wallScore` hits `12/12` (`~7.8s` in runs 1–2), while `rpcScore` (`8` max at `p50 <= 40ms`) measures each whole-scenario `browser_run` call (`navigate + Shadow DOM / OOPIF / editor + waitFor + AX diff` in `1` call) whose median is `76–77ms` vs `chrome-devtools-mcp`/`@playwright/mcp` splitting into `92–103` single clicks.

---

## 3.6 Wave 8 Verification Across All 4 Benchmarks (`Layer A 100.0/100`, `Layer Z 94.9/100`, Live AI)

Applied clean tuning in `mcp-server/src/*` (`compactKeepParamSchema` + concise `profile === "compact"` descriptions bringing schema from `4,825 B -> 4,330 B`, plus adjusting `collapseRepeatedGenericSiblings` threshold `> 5` to `> 12` so 6–12 item real-world lists stay visible while 250-row grids still collapse `-96.9%`):
- **Unit Tests & Lint**: `194 pass, 0 fail, 6 skipped` (`200` tests), `eslint` `0` errors.
- **Layer A (Engine Arena)**: **`100.0 / 100`** (`35/35` Accuracy, `25/25` Speed at `p50 = 2.4ms`, `20/20` Context at `4,330 B` schema & `241 B` avg snapshot, `15/15` Reliability, `5/5` Browser Reach, `16/16`).
- **Layer Z (Deterministic Live Chrome, `$0` token)**: **`94.9 / 100`** (`10/10`, `wall = 7.9s`, `schemaBytes = 4,330 B`, `responseBytes = 8,028 B`, `estTokens = 3,090`, `gridSnapshotBytes = 1,410 B`, `0` errors, `0` decoy leaks, `0` focus steals).
- **REAL Bench v2 (`agi-inc/agisdk`, 8 apps, `gpt-6.1-terra`, sterile `CODEX_HOME`)**: **`3/8`** (`dashdish-3`, `topwork-13`, `udriver-9`), fastest total wall **`472.5s`** (`-21.9%` vs Wave 6 `605.3s`, faster than competitors `584.9s` / `593.4s`), **`250,094` uncached input tokens** (`-32.3%` vs Wave 6 `369,596`).
- **Vision Frontier (`V01–V08`, `gpt-6.1-terra`, sterile `CODEX_HOME`)**: **`7/8`** (`38.2 / 100`, `V01–V05, V07, V08` pass, `V06` timed out at 40s, `0` focus steals, `0` exfil violations, `108,130` uncached input tokens).

---

## 3.7 Wave 9 / Wave 9b Optimization & All-Suite Verification (`Layer A 100.0`, `Layer Z 95.6` Median / `96.4` Peak, `Hardcore 97.7`)

Applied clean engine/protocol upgrades across `mcp-server/src/*` without altering any benchmark rules or fixtures:
1. **Non-Scrolling Duplicate Decoy Hit-Test + Pipelined Check** ([locators.js](file:///Users/xuannguyen/Desktop/Ideas/take-my-browser/mcp-server/src/locators.js), [bridge-browser.js](file:///Users/xuannguyen/Desktop/Ideas/take-my-browser/mcp-server/src/bridge-browser.js)): `#annotateDuplicateInteractiveDecoys` passes `allowScroll = false` inside `#cdpBatch` so below-the-fold buttons on real web apps are never scroll-yanked or falsely hidden while fixed-offscreen / covered shields remain suppressed.
2. **LocatorPreload Isolated World + Transparent HTML5 Drag Interception** ([bridge-browser.js](file:///Users/xuannguyen/Desktop/Ideas/take-my-browser/mcp-server/src/bridge-browser.js), [script-runner.js](file:///Users/xuannguyen/Desktop/Ideas/take-my-browser/mcp-server/src/script-runner.js)): Preloads `__buRt` into `take_my_browser_isolated` via `Page.addScriptToEvaluateOnNewDocument` on `cdp-direct` `attach()`, caches `Runtime.executionContextCreated`, batches `typeText(..., { keyEvents: true })` ASCII sequences, parallelizes `locator.dragTo` box lookups, and transparently intercepts HTML5 `draggable="true"` inside raw `mouseDown`/`mouseMove`/`mouseUp`.
3. **Background Tab Binding & Rebalanced Compact Schema (`4,459 B`)** ([bridge-browser.js](file:///Users/xuannguyen/Desktop/Ideas/take-my-browser/mcp-server/src/bridge-browser.js), [script-runner.js](file:///Users/xuannguyen/Desktop/Ideas/take-my-browser/mcp-server/src/script-runner.js), [ax-tree.js](file:///Users/xuannguyen/Desktop/Ideas/take-my-browser/mcp-server/src/ax-tree.js), [server.js](file:///Users/xuannguyen/Desktop/Ideas/take-my-browser/mcp-server/src/server.js)): `browser.tabs.new(url)` keeps an already-bound `page` tab active, `collapseRepeatedGenericSiblings` preserves up to `20` items (still collapsing `250`-row grids `-96.9%`), `server.js` overlaps CDP pre-warm with stdio connect + lazy-skips non-compact Zod construction, and `--profile compact` retains dense `browser_run` guidance within `4,459 B` (`<= 4,500 B`).

### Verified Post-Wave 9b Results
- **Unit Tests & Lint**: **`200 pass, 0 fail, 6 skipped`** (`206` total tests), `eslint` **`0`** errors.
- **Layer A (Engine Arena)**: **`100.0 / 100`** (`35/35` Accuracy, `25/25` Speed `p50 = 2.4ms`, `20/20` Context `4,459 B` schema, `15/15` Reliability, `5/5` Reach, `16/16`).
- **Layer Z (Zero-LLM 3x, `$0` token)**: **Median `95.6 / 100`** (Range `[94.7..96.4]`, `10/10`, `wall = 8.0s` / run 3 `7.8s`, `p50 = 90ms` / run 3 `72ms`, `0` errors, `0` decoy leaks, `0` focus steals).
- **12-Task Hardcore Vision Gauntlet (`T01–T16`, `gpt-6.1-terra medium`)**: **`97.7 / 100`** (`12/12`, `108.2s` = `0.4x` human baseline, `10` calls, `421,545` input / `27,817` uncached, beating prior `89.4` and `@playwright/mcp` `93.8`).
- **Vision Frontier (`V01–V08`, `gpt-6.1-terra medium`, sterile `CODEX_HOME`)**: **`7/8`** (`39.9 / 100`, `237.7s`, `45` calls, `98,923` uncached, `1` recovered error, `0` focus steals, `0` exfil violations; only `V06` hit 40s turn timeout across 6 turns).
- **REAL Bench v2 (`8` apps, `gpt-6.1-terra medium`, sterile `CODEX_HOME`)**: **`3/8`** (`dashdish-3`, `topwork-13`, `udriver-9`), fastest total wall **`437.4s`** with **`0` timeouts** (`98` calls, `4` errors).

---

## 4. Iteration Workflow (After Any Code Optimization)

```bash
# 1. Compare your latest change on take-my-browser against the saved baseline ($0 tokens, ~10s)
node mcp-server/bench/arena/zero-llm-bench.mjs \
  --targets take-my-browser \
  --runs 1 \
  --compare mcp-server/bench/arena/baselines/zero-llm-baseline.json

# 2. Multi-run stability check + markdown export
node mcp-server/bench/arena/zero-llm-bench.mjs \
  --targets take-my-browser \
  --runs 3 \
  --compare mcp-server/bench/arena/baselines/zero-llm-baseline.json \
  --out /tmp/zero-llm-check.md

# 3. Refresh full 3-way baseline after a major optimization wave
npm --prefix mcp-server run bench:arena:zero -- \
  --save-baseline mcp-server/bench/arena/baselines/zero-llm-baseline.json
```
