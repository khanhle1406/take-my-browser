# Hacker News (`Show HN`) Submission Kit — `take-my-browser`

> **HN Best Practices:**
> - Keep the title factual, understated, and free of superlatives (`no "3.8x faster!" or emojis in title`).
> - Submit the **GitHub URL** directly (HN readers strongly prefer reading source code / README first over landing pages).
> - Immediately post the **Author First Comment** within 2 minutes of submitting, explaining the architecture, benchmarks, and **honest limitations**.

---

## Submission Form Fields

- **Title (79 chars):**
```text
Show HN: take-my-browser – Open-source MCP to drive your real Chrome locally
```

- **URL:**
```text
https://github.com/khanhle1406/take-my-browser
```

- **Recommended Submit Time:** Tuesday, Wednesday, or Thursday between **08:30–10:30 US Eastern** (19:30–21:30 VN).

---

## Author First Comment (Post immediately after submitting)

```text
Hi HN! I built `take-my-browser` because I really liked how OpenAI Codex's built-in Browser Use extension works with your real, signed-in Chrome browser instead of launching a cold headless Playwright instance — but wanted an open-source, pure Node.js implementation that works with any MCP client (Claude Code, Cursor, Codex, Windsurf, Copilot, Antigravity) and trims down latency and context usage.

### Architecture (4 local layers, zero cloud relay)
1. **MCP Server (`mcp-server/src/server.js`, stdio)**: Exposes either all 36 granular tools (`--profile full`), 14 tools (`standard`), or 7 core tools (`compact` — 7,457 bytes / ~1,865 est. tokens vs 30,302 bytes / ~7,576 est. tokens) plus `--profile auto` based on whether the host supports lazy tool loading.
2. **Local IPC (`Unix socket` + framed JSON-RPC)**: Connects MCP tool calls to Chrome without an intermediate HTTP server. In micro-benchmarks, transferring 40 MB over the local socket takes 132.2 ms (302.6 MB/s).
3. **Native Messaging Host (`bin/chrome-native-host.js`)**: Spawns via Chrome's NativeMessagingHosts JSON manifest and bridges the Unix socket to the extension.
4. **MV3 Extension (`Portable Browser Bridge`, `v0.6.4`)**: Uses `chrome.debugger` (CDP), `chrome.tabGroups`, and `chrome.scripting` directly in your running Chrome.

### Notable implementation details
- **Event-driven waits instead of polling**: Waiting on page loads uses `0` timer polls (113.58 ms vs 130.54 ms with 10 polls), and 4 parallel tabs run in 88.86 ms vs 606.79 ms baseline (6.83x faster).
- **Persistent in-page locator runtime cache (`globalThis.__buRt` v2)**: Across 10 sequential Shadow-DOM/iframe locator calls, payload drops from 379,520 B to 1,260 B (-99.7%).
- **Compact-first AX trees & diff baselines**: `ariaSnapshot()` defaults to `mode: "compact"` (699 vs 3,812 chars, -81.7%) and shares a diff baseline with `getState()` so agents aren't re-sent unchanged trees. Scoped `locator.ariaSnapshot()` inspects just a modal or dialog subtree.
- **Persistent `browser_run` VM (`300s` timeout)**: Agents can run multi-step loops, scrape up to 10 URLs in parallel (`browser.tabs.content()`), write outputs straight to disk via `saveFile` / `saveScreenshot`, and call `endTurn()` in 1–2 tool turns.
- **Safety boundaries**:
  - Passive reads (`browser.tabs.read` / `browser.user.getTabContext` / passive `browser_get_content`) use `chrome.scripting.executeScript` without attaching `chrome.debugger`.
  - Agent tabs live in named, colored Chrome Tab Groups and temporary tabs auto-close at `end_turn` while leaving personal tabs untouched.
  - `evaluate()` parses expressions with `acorn` (`assertReadOnly`) and rejects assignments, DOM mutations, storage writes, and network calls.
  - Agents are explicitly instructed to call `markHandoff()` on login walls, 2FA, or CAPTCHAs rather than trying to automate past them.

### Live Same-Model Benchmark
Tested end-to-end against a deterministic 4-task real-Chrome portal (`npm --prefix mcp-server run bench:agents -- --mode same-model`, identical model, both scoring 100/100):
- Wall-clock: 55.79s vs 78.38s (28.8% faster)
- Browser execution time: 3.48s vs 13.21s (3.80x faster)
- Browser tool calls: 8 vs 12 (-33.3%)
- Total input tokens (incl. cache): 305,934 vs 636,008 (-51.9%)

### Honest limitations & trade-offs right now
- **Node.js `>=26.12.1` required** (uses modern Node runtime features and persistent REPL error handling).
- **Chrome extension step**: Because it isn't on the Chrome Web Store yet, setup copies the MV3 bundle to `~/.local/share/browser-use/extension` and you load it unpacked once in `chrome://extensions` with Developer Mode on.
- **Windows native host**: `install` auto-writes NativeMessagingHosts manifests on macOS and Linux; Windows currently requires adding the Chrome registry key manually.
- **`assertReadOnly` is an AST policy check, not a hardware sandbox**: It catches accidental/unwanted mutations cleanly in JS expressions, though CDP still trusts the local machine user who installed the bridge.

Website & full tables: https://take-my-browser.vercel.app
Code (MIT): https://github.com/khanhle1406/take-my-browser

Would love feedback from folks building MCP servers or running browser QA agents locally — especially around MV3 extension stability and client profile defaults.
```
