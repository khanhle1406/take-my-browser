# X (Twitter) & Social Launch Copy — `take-my-browser`

> **Algorithm rule #1:** Do **NOT** put any external link inside Tweet #1. X suppresses posts with outbound links. Attach your 35s Before/After MP4 video natively to Tweet #1, then post **Reply #1** within 30 seconds containing the GitHub + website links.

---

## Option A — Primary Viral Launch Tweet (Recommended)

> **Attachment:** 35-second Before/After video (`take-my-browser-launch-1080p.mp4`)

```text
Codex's built-in Browser Use feature is ridiculously good — it controls your real signed-in Chrome instead of spawning a cold Playwright browser.

The only catch? It's locked inside Codex.

So I rebuilt it from scratch as an open-source local MCP for Claude Code, Cursor, Antigravity, Windsurf, and Codex:

• 3.80x faster browser execution
• 51.9% fewer input tokens
• Keeps your cookies, logins, and personal tabs untouched in named Chrome Tab Groups
• Zero cloud servers, zero Playwright downloads

100% open-source (MIT). Repo, live site & 1-command install below ↓
```

---

## Option B — Shorter Punchy Alternative (Higher Skim Speed)

> **Attachment:** 35-second Before/After video (`take-my-browser-launch-1080p.mp4`)

```text
Stop letting coding agents burn half your token limit on cold Playwright sessions and raw HTML dumps.

I built an open-source clone of Codex's Browser Use MCP that plugs straight into your running Chrome for Claude Code, Cursor, Codex, and Windsurf:

- 3.80x faster browser execution
- 51.9% fewer input tokens
- Named Tab Groups leave personal tabs untouched
- Pauses cleanly for logins, 2FA, and CAPTCHAs

MIT licensed. Install + benchmarks in reply ↓
```

---

## Reply #1 — Links & 1-Line Install (Post within 30 seconds)

```text
Repo (MIT): https://github.com/khanhle1406/take-my-browser
Docs & Benchmarks: https://take-my-browser.vercel.app

Install in 1 command (Claude Code / Cursor / Codex / Antigravity):
npx -y take-my-browser install --client claude_code --write --skill --profile auto

Or add just the agent skill:
npx skills add https://github.com/khanhle1406/take-my-browser
```

---

## Reply #2 — Architecture & Reproducible Benchmarks

```text
Why it's faster & cheaper than both Playwright MCPs and the stock Chrome plugin (same model, 100/100 score on both):

• Browser exec time: 3.48s vs 13.21s (3.80x faster)
• Total input tokens: 305,934 vs 636,008 (-51.9%)
• `--profile compact`: 7 core tools (~1,865 tokens vs ~7,576, -75.4%)
• Event-driven waits over Unix socket + Native Messaging (zero timer polling)
• Persistent in-page locator runtime cache (-99.7% payload across 10 calls)

Run the benchmarks yourself:
npm --prefix mcp-server run bench
```

---

## Reply #3 — Safety & Real-Chrome Ergonomics

```text
Built so it doesn't wreck your daily browser:

1. Isolated colored Tab Groups (`browser.nameSession`) keep personal tabs separate and auto-close temporary agent tabs when finished
2. Passive user-tab reads (`browser.tabs.read()`) without attaching the Chrome debugger
3. Read-only `evaluate()` AST guard (via `acorn`) blocks page/storage/network mutations
4. Never bypasses CAPTCHAs or 2FA — calls `markHandoff()` and hands the tab back to you
```

---

## +12h Quote-Retweet (Asia / Europe Timezone Bump)

> Quote Tweet #1 ~12 hours later when US followers wake up again or APAC/EU traffic peaks.

```text
Quick architecture detail people asked about:

Everything runs locally in pure Node.js + Manifest V3 Chrome extension over Unix sockets + Native Messaging — zero cloud relay and zero Electron/Playwright download.

Tested live across Shadow DOM, cross-origin iframes, CKEditor/Quill, and parallel multi-tab extraction (`browser.tabs.content` handles up to 10 URLs concurrently).
```

---

## Vietnamese Post Variant (Facebook Dev Groups / Threads / LinkedIn / X VN)

> **Đính kèm:** Video 35s Before/After hoặc ảnh `og-image.jpg`

```text
Tính năng Browser Use của OpenAI Codex rất ngon vì nó điều khiển thẳng Chrome đang đăng nhập thay vì mở Playwright trắng tinh — nhưng lại bị khóa cứng chỉ dùng được bên trong Codex.

Mình vừa làm lại thành bản open-source MCP (MIT) chạy cục bộ 100%, dùng được cho mọi coding agent (Antigravity, Claude Code, Cursor, Codex, Windsurf, Copilot):

✅ Giữ nguyên cookie/login của Chrome thật, tự gom tab của AI vào Chrome Tab Group riêng (không đụng tab cá nhân)
✅ Nhanh hơn 3.80x khi thao tác trình duyệt & tiết kiệm 51.9% input token (benchmark live cùng 1 model, cùng đạt 100/100)
✅ Profile `compact` giảm 75.4% dung lượng schema MCP (chỉ 7 tool cốt lõi)
✅ Đụng login / 2FA / CAPTCHA là tự dừng (`handoff`) để người dùng nhập tay, không bao giờ tự vượt rào

Website & Benchmark: https://take-my-browser.vercel.app
GitHub (MIT): https://github.com/khanhle1406/take-my-browser

Cài đặt:
npx -y take-my-browser install --client antigravity --write --skill

Mời anh em dùng thử và cho góp ý!
```
