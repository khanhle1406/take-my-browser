---
title: "Why I Built an Open-Source Clone of Codex Browser Use (and Made It 3.8x Faster with 52% Fewer Tokens)"
published: false
description: "How take-my-browser lets Claude Code, Cursor, Codex, and Antigravity control your real signed-in Chrome browser over a local MCP bridge — without Playwright overhead."
tags: mcp, ai, chrome, opensource
canonical_url: https://take-my-browser.vercel.app
cover_image: https://take-my-browser.vercel.app/og-image.jpg
---

If you've ever asked an AI coding agent to test your web app or inspect a dashboard you're already logged into, you probably ran into the Playwright MCP wall:

1. **Cold browser on every run**: No cookies, no saved logins, no extensions — either your agent stalls on an auth wall or wastes 5 tool calls trying to sign in.
2. **Heavy binaries**: Downloading separate Chromium builds just to click three buttons on `localhost:3000`.
3. **Massive context bloat**: Sending giant raw HTML dumps or full-viewport PNGs on every single step burns through input tokens fast.

OpenAI solved this cleanly inside **Codex** with its built-in **Browser Use** plugin: connect straight to your running Chrome browser, represent pages as short numbered accessibility outlines instead of raw DOM, isolate agent tabs into colored Chrome Tab Groups, and run multi-step scripts in one call.

The catch? **It only works inside Codex.**

So I built **[take-my-browser](https://github.com/khanhle1406/take-my-browser)** — a 100% open-source (MIT), pure Node.js + Manifest V3 Chrome extension clone that works with **every MCP coding agent** (Claude Code, Cursor, Antigravity, Windsurf, Codex CLI, GitHub Copilot, Command Code, and OpenCode) — and tuned it to run significantly faster while cutting token consumption roughly in half.

---

## The 4-Layer Local Architecture

Everything stays on your machine — no cloud proxy, no Playwright binary, and no background HTTP server exposed to the network:

1. **MCP Server (`stdio`, v4.8.1)**: Speaks standard MCP to your coding agent with three selectable tool profiles (`compact`, `standard`, `full`) plus `--profile auto`.
2. **Local IPC (`Unix socket` + framed JSON-RPC)**: Low-overhead binary framing achieving **302.6 MB/s** (`132.20 ms` for `40 MB`) in local benchmarks.
3. **Native Messaging Host**: Bridges the Unix socket cleanly into Chrome using standard `NativeMessagingHosts` manifests.
4. **MV3 Chrome Extension (`Portable Browser Bridge`, v0.6.4)**: Runs `chrome.debugger` (CDP), `chrome.tabGroups`, and `chrome.scripting` inside your live browser, complete with a non-blocking virtual cursor so you can see exactly where your agent clicks and types.

---

## Why It's 3.80x Faster & Uses 51.9% Fewer Tokens

When we benchmarked `take-my-browser --profile compact` head-to-head against Codex's built-in Chrome plugin on the **exact same model** (`gpt-6.1-terra medium`) across a 4-task real-Chrome evaluation suite (modal scraping, Shadow DOM + `contenteditable` form submission, element screenshot Proof of Work, and token audit — both scoring `100 / 100`):

| Metric | Codex Built-in Chrome Plugin | `take-my-browser v4.8.1` (`--profile compact`) | Verified Gain |
| --- | ---: | ---: | --- |
| **Task Score** | `100 / 100` | **`100 / 100`** | Equal accuracy (`8/8` modals, `1` submit) |
| **Total Wall-Clock** | `78.38s` | **`55.79s`** | **28.8% faster** (`-22.59s`) |
| **Time to First Browser Action** | `28.65s` | **`12.86s`** | **55.1% faster** |
| **Browser Execution Time** | `13.21s` | **`3.48s`** | **3.80x faster** (`-73.7%`) |
| **Browser Tool Calls** | `12` | **`8`** | **33.3% fewer calls** |
| **Total Input Tokens (incl. cache)** | `636,008` | **`305,934`** | **51.9% fewer tokens** |
| **Uncached Input Tokens** | `52,584` | **`20,494`** | **61.0% fewer tokens** |

*(Reproducible anytime with `npm --prefix mcp-server run bench:agents -- --mode same-model` and `npm --prefix mcp-server run bench`.)*

Four engineering choices drive those numbers:

### 1. `--profile compact` (75.4% Smaller Tool Schema)
IDE clients like Cursor, Windsurf, and Antigravity support lazy tool loading, so they get all **36 tools**. Non-lazy CLI agents (Claude Code, Codex, Copilot, Command Code, OpenCode) would normally pay `30,302` bytes (`~7,576` est. tokens) on every turn just in tool definitions. Passing `--profile compact` (or `--profile auto`) registers only **7 core tools** (`7,457` bytes / `~1,865` est. tokens).

### 2. Compact-First AX Trees + Shared Diff Baselines
Snapshots default to `mode: "compact"`, trimming accessibility output by **81.7%** (`3,812` -> `699` chars). Better yet, `ariaSnapshot()` and `getState()` share one diff baseline, and `locator.ariaSnapshot()` lets an agent inspect just a single modal or dialog instead of re-reading the entire page.

### 3. Persistent `300s` Scripts + Parallel Multi-URL Reads
Instead of 15 turn-by-turn round trips, `browser_run` executes persistent multi-step JavaScript (`timeout_ms` up to `300,000`), runs up to 10 URLs concurrently via `browser.tabs.content()`, and writes large extracts or tightly clipped element screenshots (`locator.saveScreenshot()`) directly to disk — keeping chat context tiny.

### 4. Event-Driven Waits & In-Page Locator Cache
Instead of polling on fixed timers, page/tab operations listen directly to Chrome events (completing 4 parallel tabs in `88.86 ms` vs `606.79 ms` — **6.83x faster**). Inside the page, our persistent locator runtime cache (`globalThis.__buRt` v2) shrinks 10 warm Shadow-DOM/iframe locator payloads from `379,520 B` to `1,260 B` (**99.7% reduction**).

---

## Respecting Your Real Chrome Browser

Giving an AI agent access to your everyday Chrome shouldn't mean chaos in your tab bar:

- **Named Chrome Tab Groups**: `browser.nameSession("App QA", "cyan")` puts agent tabs in a neatly labeled colored group while leaving your personal tabs and unrelated windows completely untouched. Temporary tabs auto-close cleanly on `browser_end_turn`.
- **Zero-debugger passive reads**: When you just want an agent to summarize an already-open tab, `browser.tabs.read(id)` / `browser.user.getTabContext(id)` uses `chrome.scripting` without attaching the Chrome debugger banner.
- **AST-guarded read-only checks**: `browser_evaluate` parses expressions with `acorn` and blocks assignments, DOM mutations, storage writes, and network calls.
- **Safe auth & CAPTCHA handoffs**: Agents are instructed never to attempt bypassing logins, 2FA, or CAPTCHAs. Calling `markHandoff()` keeps the tab open so you sign in yourself, then the agent picks up where it left off.

---

## Quick Start (1-Command Install)

Requirements: **Node.js 26.12.1+**, npm, and Chrome (or Chromium, Edge, or Brave).

```sh
# Install MCP config + Chrome extension + skill bundle + rules for your agent
npx -y take-my-browser install --client claude_code --write --skill --profile auto
```

Supported `--client` targets: `antigravity`, `claude_code`, `codex`, `cursor`, `windsurf`, `copilot`, `commandcode`, `opencode`, `generic`.

Then load the extension once in Chrome:
1. Open `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked** and select `~/.local/share/browser-use/extension`
4. Restart your coding agent

Want just the agent skill instructions & cookbook?
```sh
npx skills add https://github.com/khanhle1406/take-my-browser
```

---

## Links & Source

- **Live Website & Showcase:** https://take-my-browser.vercel.app
- **GitHub Repository (MIT):** https://github.com/khanhle1406/take-my-browser

If you try it on your own frontend QA workflow or multi-tab scraping scripts, open an issue or PR on GitHub — I'd love to hear how it performs for your stack!
