# Asia Dev Communities (CN / JP), Discord `#showcase` & Newsletter/YouTuber Pitch

---

## 1. V2EX (`/go/share`) — Simplified Chinese

> **Best time:** Weekday morning 09:00–10:30 GMT+8 (08:00–09:30 VN)

**Title:**
```text
开源了一个本地 Chrome MCP 桥接工具 take-my-browser：让 Claude Code / Cursor / Codex 直接控制你已登录的 Chrome（比原版快 3.8 倍，省 52% Token）
```

**Body:**
```markdown
用过 Playwright MCP 的朋友应该都有两个痛点：
1. 每次启动都是全新的无状态浏览器，没有 Cookie 和登录态，测后台系统非常麻烦；
2. 动不动把整页 DOM 或大图塞进上下文，几步对话 Token 就见底了。

OpenAI Codex 内置的 Browser Use 直接连本地真实 Chrome，体验非常好，但遗憾的是只限 Codex 内部使用。

于是我用纯 Node.js + Chrome MV3 扩展从零重写了一个 **100% 开源（MIT）** 的本地版本 **`take-my-browser`**，支持 **Claude Code、Cursor、Codex CLI、Antigravity、Windsurf、GitHub Copilot、OpenCode** 等所有 MCP 客户端，并针对速度和 Token 消耗做了深度优化：

### 核心特性
- **直接复用真实 Chrome 登录态**：不用重复登录，个人标签页与 AI 任务标签页通过 **Chrome Tab Groups（彩色分组）** 自动隔离，任务结束自动清理临时标签。
- **不弹调试条的只读读取**：读取用户已打开页面支持无 Debugger 模式（`browser.tabs.read()`）。
- **Token 省到底**：
  - `--profile compact` 只暴露 7 个核心工具，固定 Schema 减少 **75.4%**（`~1,865` vs `~7,576` tokens）；
  - 默认紧凑无障碍树（AX `compact`）+ 统一 Diff 基线 + 局部子树快照 `locator.ariaSnapshot()`，省 **81.7%** 输出；
  - 支持在单次 `browser_run` 中执行最长 300 秒的多步脚本（含 Shadow DOM、跨域 iframe、富文本编辑器）及最多 10 个标签页并发抓取，并直接用 `saveFile` / `saveScreenshot` 落盘，不污染聊天上下文。
- **遇到登录 / 2FA / CAPTCHA 自动交接**：调用 `markHandoff()` 暂停并留给人工处理，绝不尝试绕过安全校验。

### 实测对比（同模型 Live Chrome 4 项任务基准，均满分 100/100）
- 浏览器执行耗时：`3.48s` vs `13.21s`（**快 3.80 倍**）
- 总输入 Token：`305,934` vs `636,008`（**减少 51.9%**）
- 端到端总耗时：`55.79s` vs `78.38s`（**快 28.8%**）
- 4 标签页并发微基准：`88.86 ms` vs `606.79 ms`（**快 6.83 倍**）

### 一行命令安装（需 Node.js >= 26.12.1）
```sh
npx -y take-my-browser install --client claude_code --write --skill --profile auto
```
并在 `chrome://extensions` 开启开发者模式后加载一次 `~/.local/share/browser-use/extension` 即可。

- **GitHub (MIT):** https://github.com/khanhle1406/take-my-browser
- **官网与完整 Benchmark:** https://take-my-browser.vercel.app

欢迎各位体验并提 Issue / PR！
```

---

## 2. Zhihu / 掘金 (Juejin) Short Launch Note — Simplified Chinese

```markdown
**告别冷启动 Playwright：用本地开源 MCP 让 Claude Code / Cursor 直接操控你的真实 Chrome**

最近做了个开源项目 **`take-my-browser`**（MIT 协议），把 OpenAI Codex 内置的 Browser Use 工作流开放给所有支持 MCP 的 AI 编程助手（Antigravity、Claude Code、Cursor、Windsurf、Copilot、Codex CLI、OpenCode）。

为什么要做它？
- **不下载额外浏览器，保留所有登录态**：通过轻量 MV3 扩展 + Native Messaging + 本地 Unix Socket 直连当前运行的 Chrome。
- **Tab 分组强隔离**：AI 创建的标签页自动归入带颜色和名称的 Chrome Tab Group，不影响你正在看的日常页面。
- **同模型实测对比**：在 4 项真实 Chrome 任务上同样拿到 `100/100`，浏览器执行速度提升 **3.80x**（`3.48s` vs `13.21s`），总输入 Token 降低 **51.9%**（`305,934` vs `636,008`），`--profile compact` 工具定义体积缩减 **75.4%**。

项目主页：https://take-my-browser.vercel.app
开源地址：https://github.com/khanhle1406/take-my-browser
```

---

## 3. Zenn / Qiita / X Japan — Natural Japanese

```markdown
OpenAI Codex 内蔵の Browser Use のように「普段使っているログイン済みの Chrome」を直接操作でき、**Claude Code / Cursor / Codex / Windsurf / Antigravity** などあらゆる MCP クライアントで動く OSS（MIT）**`take-my-browser`** を公開しました。

Playwright MCP と違い、重いブラウザの別途ダウンロードも毎回ゼロからのログインも不要です。

**主な特徴：**
- 既存の Cookie / ログイン状態を維持したまま動作（個人タブは色付き Chrome Tab Group で安全に分離）
- 同一モデル・同一タスク実測ベンチマーク（100/100 満点）で **ブラウザ実行 3.80x 高速化**（3.48s vs 13.21s）、**入力トークン 51.9% 削減**
- CLI エージェント向けの `--profile compact` でツール定義トークンを **75.4% 削減**（7ツール / ~1,865 tokens）
- Shadow DOM・クロスオリジン iframe・最大 10 タブ並列抽出・ローカル `saveFile` / 要素スクリーンショット対応
- ログイン画面や CAPTCHA 検出時は `markHandoff()` で安全に一時停止してユーザーに引き継ぎ

Webサイト: https://take-my-browser.vercel.app
GitHub (MIT): https://github.com/khanhle1406/take-my-browser
インストール: `npx -y take-my-browser install --client claude_code --write --skill --profile auto`
```

---

## 4. Discord `#showcase` Blurbs (MCP / Claude / Cursor / Codex Servers)

### Short Version (Clean, high signal, <=10 lines)
> **Attach:** 35s Before/After video

```markdown
Hey folks! Built **`take-my-browser`** (MIT) — an open-source local MCP that gives any coding agent (Claude Code, Cursor, Codex, Antigravity, Windsurf) your **real signed-in Chrome browser**, inspired by Codex's built-in Browser Use.

• Keeps existing cookies/logins, isolates AI tabs in colored Chrome Tab Groups, cleans up temp tabs on finish
• Same-model real Chrome benchmark (`100/100`): **3.80x faster browser execution** (`3.48s` vs `13.21s`) and **51.9% fewer input tokens** (`305k` vs `636k`)
• `--profile compact` drops MCP schema size by **75.4%** (`7` core tools) + `browser_run` handles Shadow DOM, OOPIFs, and up to `10` parallel tabs in 1 call

**Install:** `npx -y take-my-browser install --client claude_code --write --skill --profile auto`
**Website:** https://take-my-browser.vercel.app | **Repo:** https://github.com/khanhle1406/take-my-browser
```

---

## 5. YouTuber & Tech Newsletter Pitch Template (`daily.dev`, `TLDR AI`, MCP Creators)

**Subject:**
```text
Open-source Browser Use MCP for Claude Code & Cursor — 3.8x faster, 52% fewer tokens (live benchmarks + 35s demo)
```

**Body:**
```text
Hi [Name],

Thought this might be a great fit for [Channel / Newsletter] if you're covering Claude Code / Cursor / MCP developer workflows:

I built **take-my-browser** (MIT) — an open-source local clone of OpenAI Codex's Browser Use that works across **Claude Code, Cursor, Windsurf, Codex, Copilot, and Antigravity**.

Why developers are switching from Playwright MCP to it:
- Controls your **existing signed-in Chrome** (no auth walls on every run, no Playwright binary)
- Keeps personal tabs safe inside **named colored Chrome Tab Groups**
- **Reproducible same-model Chrome benchmark (`100/100` grade):** `3.80x` faster browser execution (`3.48s` vs `13.21s`), `51.9%` fewer input tokens (`305k` vs `636k`), and `--profile compact` cuts MCP tool schema bloat by `75.4%` (`7` core tools).

Everything is ready to test in 1 command (`npx -y take-my-browser install ...` or `npx skills add https://github.com/khanhle1406/take-my-browser`):
- Live Interactive Website & Benchmarks: https://take-my-browser.vercel.app
- GitHub Repository: https://github.com/khanhle1406/take-my-browser
- 35s Before/After Demo Video: [Attach video or GitHub Release link]

Happy to send over any architecture notes or extra demos if helpful!

Best,
Khanh Le
```
