# Reddit Launch Posts — `take-my-browser`

> **Reddit posting rules (strict):**
> - **Upload the 35s MP4 video natively** on Reddit (or attach it on video-supported subs) so viewers do NOT have to click off-site to see what it does.
> - **Stagger posts by 30–60 minutes** across subreddits so Reddit's spam filter doesn't rate-limit or auto-hide them.
> - Never ask for stars or upvotes; invite technical critique and feedback.

---

## 1. `r/ClaudeAI`

- **Best time:** Tuesday–Thursday, 09:30–11:00 US Eastern (20:30–22:00 VN)
- **Suggested Flair:** `Showcase` or `MCP / Tools`
- **Attachment:** Native 35s Before/After MP4 clip

**Title:**
```text
I built an open-source local MCP that lets Claude Code drive your real Chrome browser (with 7-tool compact profile to save context)
```

**Body:**
```markdown
If you use Playwright MCP with Claude Code, you've probably hit the same two annoyances:

1. Every session launches a cold Chromium instance with zero cookies/logins, so testing authenticated dashboards means automating login flows on every run (or hitting bot walls).
2. A single page dump or 10+ step turn-by-turn clicks quietly chews through a huge chunk of your context window.

OpenAI's built-in Browser Use solved this nicely inside Codex by connecting directly to your running Chrome and returning short accessibility outlines — except it's locked to Codex.

So I built **`take-my-browser`** (MIT, pure Node.js + MV3 Chrome extension) so Claude Code (and Cursor, Windsurf, Codex, Antigravity) can get the same workflow, tuned further for speed and low token burn.

### What makes it nice specifically for Claude Code
- **`--profile compact` saves 75.4% tool schema tokens:** Instead of loading 36 individual browser tools into every prompt (`~7,576` est. tokens), `compact` exposes 7 core tools (`7,457` bytes / `~1,865` est. tokens) built around `browser_run`, `browser_batch`, `browser_get_state`, `browser_goto`, `browser_list_tabs`, `browser_screenshot`, and `browser_end_turn`.
- **Whole multi-step flows in 1 turn:** `browser_run` executes persistent JavaScript against auto-waiting Shadow-DOM locators for up to `300s`, extracts up to 10 URLs in parallel (`browser.tabs.content()`), and writes large tables/screenshots directly to disk (`saveFile` / `saveScreenshot`) instead of pasting JSON blobs into chat.
- **Uses your real Chrome safely:** Connects to your existing cookies/sessions while isolating agent work inside named, colored Chrome Tab Groups. Temporary tabs clean up automatically on `end_turn`, passive reads inspect open tabs without attaching the Chrome debugger, and hitting 2FA/CAPTCHA triggers `markHandoff()` so you sign in yourself.

### Benchmarks (Live Chrome, Same Model `100/100` Grade)
Running the exact same 4-task browser suite (`npm --prefix mcp-server run bench:agents -- --mode same-model`):
- **Browser execution time:** `3.48s` vs `13.21s` (**3.80x faster**)
- **Total input tokens:** `305,934` vs `636,008` (**51.9% fewer**)
- **Total wall-clock:** `55.79s` vs `78.38s` (**28.8% faster**)

### 1-Command Setup
*(Requires Node 26.12.1+ and one-time unpacked Chrome extension load at `~/.local/share/browser-use/extension`)*

```sh
npx -y take-my-browser install --client claude_code --write --skill --profile auto
```

Or install just the `SKILL.md` bundle:

```sh
npx skills add https://github.com/khanhle1406/take-my-browser
```

- **GitHub (MIT):** https://github.com/khanhle1406/take-my-browser
- **Live Site & Full Benchmarks:** https://take-my-browser.vercel.app

Happy to answer any questions about the Native Messaging / CDP internals or hear what edge cases break on your sites!
```

---

## 2. `r/cursor`

- **Best time:** 45 min after `r/ClaudeAI`
- **Suggested Flair:** `MCP` / `Showcase`
- **Attachment:** Native 35s Before/After MP4 clip

**Title:**
```text
Open-source local MCP that connects Cursor straight to your real Chrome (keeps logins, captures network bodies, element screenshots, auto-writes `.cursor/rules`)
```

**Body:**
```markdown
Built **`take-my-browser`** because I wanted Cursor to test live frontend apps inside my actual signed-in Chrome instead of fighting cold Playwright instances on every QA pass.

### One command wires up Cursor automatically
```sh
npx -y take-my-browser install --client cursor --write --skill
```
This copies the lightweight MV3 extension (**Portable Browser Bridge**, `v0.6.4`), registers Chrome Native Messaging, safely merges into `~/.cursor/mcp.json` (creating a `.bak` first), installs `SKILL.md` + cookbook into `~/.cursor/skills/take-my-browser/`, and writes `~/.cursor/rules/browser_use.mdc` with `alwaysApply: true`.

*(Then load `~/.local/share/browser-use/extension` once in `chrome://extensions`.)*

### Practical frontend QA things it does out of the box
- **Visual cursor + Chrome Tab Groups:** Cursor opens tabs in a named colored Tab Group (leaving your personal tabs untouched) and shows a non-blocking virtual cursor while clicking/typing.
- **Tight element Proof-of-Work screenshots:** `locator.saveScreenshot(path, { padding: 12, emit: true })` clips directly to the component instead of dumping giant full-page PNGs.
- **API response & console debugging:** Capture console errors + `tab.dev.enableNetwork({ captureBodies: true })` / `tab.dev.responseBody(reqId)` alongside Shadow DOM & cross-origin iframe interaction.
- **Low token usage:** Compact AX tree defaults (`~81.7%` smaller than full tree) + unified diff baselines so Cursor doesn't re-read the whole DOM on every click.

In our live 4-task Chrome benchmark (vs Codex's built-in Chrome plugin on the same model), it ran **3.80x faster** in browser execution (`3.48s` vs `13.21s`) and used **51.9% fewer input tokens**.

- **GitHub (MIT):** https://github.com/khanhle1406/take-my-browser
- **Website & Docs:** https://take-my-browser.vercel.app

Curious what QA workflows you run most inside Cursor so I can add more recipes to the cookbook.
```

---

## 3. `r/codex`

- **Best time:** 45 min after `r/cursor`
- **Suggested Flair:** `Showcase` / `Open Source`

**Title:**
```text
Codex's Browser Use plugin is awesome, so I rebuilt it from scratch in MIT Node.js for every coding agent — and benchmarked it 3.80x faster on browser exec
```

**Body:**
```markdown
Credit where it's due: OpenAI Codex nailed the ergonomics of browser automation by skipping heavy Playwright downloads, driving your real Chrome through Native Messaging + CDP, and keeping tabs tidy in named Tab Groups.

My only frustration was not being able to use that exact workflow across Codex, Claude Code, Cursor, Antigravity, and Windsurf with one shared setup.

So I built **`take-my-browser`** — a pure Node.js + Manifest V3 Chrome extension clone (`MIT`), and spent a bunch of time profiling where latency and tokens were going.

### Key optimizations over the baseline architecture
1. **Event-driven waits instead of timer polling:** Waiting for page loads/assets does `0` poll checks (`113.58 ms`), and 4 parallel tabs complete in `88.86 ms` vs `606.79 ms` (**6.83x faster**).
2. **Persistent in-page locator runtime cache (`globalThis.__buRt` v2):** Cuts 10 warm locator calls from `379,520 B` down to `1,260 B` (**99.7% smaller payload**).
3. **`compact` AX mode + `--profile auto` / `compact`:** Keeps only 7 core tools (`7,457 B` vs `30,302 B`) for CLI agents like Codex while full-IDE users keep all 36 tools.
4. **Workspace TOML config + skill installer:**
   ```sh
   npx -y take-my-browser config --client codex --profile auto
   npx -y take-my-browser install --client codex --skill
   ```

### Live Same-Model Benchmark (`gpt-6.1-terra medium`, Real Chrome)
Both scored `100 / 100` on the same 4-task suite (reproducible via `npm --prefix mcp-server run bench:agents -- --mode same-model`):

| Metric | Stock Built-in Plugin | `take-my-browser` | Gain |
| --- | ---: | ---: | --- |
| Total Wall-Clock | `78.38s` | **`55.79s`** | **28.8% faster** |
| TTFA (Time to First Action) | `28.65s` | **`12.86s`** | **55.1% faster** |
| Browser Execution Time | `13.21s` | **`3.48s`** | **3.80x faster** |
| Browser Tool Calls | `12` | **`8`** | **33.3% fewer** |
| Total Input Tokens | `636,008` | **`305,934`** | **51.9% fewer** |

- **Repo (MIT):** https://github.com/khanhle1406/take-my-browser
- **Live Site:** https://take-my-browser.vercel.app

Note: Requires Node.js `>=26.12.1` and loading `~/.local/share/browser-use/extension` unpacked once in Chrome. Feedback and PRs welcome!
```

---

## 4. `r/LocalLLaMA`

- **Best time:** Same afternoon or next morning
- **Suggested Flair:** `Resources` / `Tools`

**Title:**
```text
Built a 100% local Chrome MCP bridge that cuts browser tool schema by 75.4% and AX page dumps by 81.7% (designed for tight context budgets)
```

**Body:**
```markdown
If you connect local models (or tight-context agents) to Playwright MCPs, tool schemas + giant accessibility/HTML trees blow past your context window after 3 clicks.

I built **`take-my-browser`** (MIT, pure Node.js + Chrome MV3 extension, zero cloud servers) around aggressive token compression and local-first execution:

- **7-tool `--profile compact` (`~1,865` est. tokens):** Shrinks fixed MCP tool definitions by **75.4%** compared to all 36 tools (`30,302 B` -> `7,457 B`).
- **Compact AX snapshots & Markdown extraction:** Default `compact` accessibility trees shrink output by **81.7%** (`3,812` -> `699` chars) with unified diff-only deltas across steps; `markdown` content export shrinks raw page text by **94.1%** (`1,524` -> `90` chars).
- **Zero-bloat file offloading:** `browser_run` runs up to `300s` scripts locally with `saveFile()` / `saveScreenshot()`, returning only `{ file, bytes, count }` into model context instead of raw tables/base64 PNGs.
- **Ast-verified read-only `evaluate()` (`acorn`):** Prevents scripts from mutating DOM/storage or calling `fetch` when doing quick read checks.
- **100% local:** Talks directly over a local Unix domain socket + Chrome Native Messaging to your running Chrome browser.

In a live end-to-end Chrome test suite (same model, equal `100/100` task score), total input tokens dropped from `636,008` to **`305,934` (-51.9%)** and browser execution sped up **3.80x**.

- **GitHub:** https://github.com/khanhle1406/take-my-browser
- **Website & Docs:** https://take-my-browser.vercel.app
```
