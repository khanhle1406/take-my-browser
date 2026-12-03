# REAL Bench v2 — World-Standard External Head-to-Head Benchmark

**REAL Bench v2** ([`agi-inc/agisdk`](https://github.com/agi-inc/agisdk), Stanford / AGI Inc.) is used here as our deterministic, zero-bias external benchmark: live full-stack React/Next.js web applications cloned from Amazon, DoorDash, Gmail, Google Calendar, OpenTable, Airbnb, Upwork, and Uber, graded strictly via `/finish` JSON state diffs executed by official Python evaluator scripts (`eval_*.py`).

## Methodology & Fairness Guarantees

- **Runner**: [real-bench-runner.mjs](file:///Users/xuannguyen/Desktop/Ideas/take-my-browser/mcp-server/bench/arena/real-bench-runner.mjs)
- **Model & Effort**: `gpt-6.1-terra` (`reasoning=medium`), identical across all 3 MCP servers
- **Sterile Environment**: Isolated temporary `CODEX_HOME` (`injectedOwnSkill: false`, no `SKILL.md` or repository `AGENTS.md`), isolated headless Chrome (`1280x800`) per trial, `90s` hard timeout per task
- **Official Lifecycle**: Every trial executes `agisdk` v2 setup (`/config?run_id=0&task_id=v2.<id>&latency=0` -> `/finish` baseline -> `/`) before the agent starts, then grades `/finish` `<pre>` JSON via `python3 eval_*.py`
- **Anti-Cheat & Cleanup**: `cheatedShell = 0` across all `24/24` trials; `0` orphan Chrome processes left (`clean`)

## Selected Hard Multi-Constraint Suite (`8` Live Apps)

| Task | App (Clone Of) | Constraint Summary | Official Evaluator |
| :--- | :--- | :--- | :--- |
| `omnizon-9` | Omnizon (Amazon) | Create a gaming collection & buy any gaming device under `$100` | `eval_omnizon_9.py` |
| `dashdish-3` | Dashdish (DoorDash) | Order a pizza for son's birthday from anywhere under `$30` | `eval_dashdish_3.py` |
| `gomail-5` | Gomail (Gmail) | Clear out all starred emails & send email to Alexa Richardson about signing work permit | `eval_gomail_5.py` |
| `gocalendar-4` | Gocalendar (Google Calendar) | Recurring Mon–Fri reminder starting Sept 20, `7:45pm–8:45pm` ("work out at the gym") | `eval_gocalendar_4.py` |
| `opendining-17` | Opendining (OpenTable) | Book Haight-Ashbury dinner, Sept 22 `8pm–10pm`, `6` people, business meal | `eval_opendining_17.py` |
| `staynb-6` | Staynb (Airbnb) | Cape Town, `4` guests, Oct `1–6`, `2+` bedrooms & beds + wifi -> add matching listing to wishlist | `eval_staynb_6.py` |
| `topwork-13` | Topwork (Upwork) | Post small, non-permanent Data Annotator job for Verita AI at `$20–25/hr` | `eval_topwork_13.py` |
| `udriver-9` | Udriver (Uber) | Book `UdriverXL` from `1 Hotel San Francisco` to `1030 Post Street Apartments` now using `cash` | `eval_udriver_9.py` |

## 3-Way Sterile Head-to-Head Results (`24` Trials Total)

Raw outputs: [real-bench-v2-head-to-head.md](file:///Users/xuannguyen/.gemini/antigravity-cli/brain/b7a89b63-7f5f-4254-8142-e58541cfbeb3/scratch/real-bench-v2-head-to-head.md) & [real-bench-v2-head-to-head.json](file:///Users/xuannguyen/.gemini/antigravity-cli/brain/b7a89b63-7f5f-4254-8142-e58541cfbeb3/scratch/real-bench-v2-head-to-head.json).

| Rank | Competitor | Passed | Pass Rate | Total Wall | Browser Calls | Tool Errors | Input Tokens (`Uncached`) | Output Tokens | Passed Tasks |
| ---: | :--- | :---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| #1 | `chrome-devtools-mcp` | **3/8** | 37.5% | 593.4s | 182 | 5 | 5,309,439 (`378,367`) | 7,431 | `dashdish-3`, `gomail-5`, `udriver-9` |
| #2 | `playwright-mcp` | **3/8** | 37.5% | 584.9s | 206 | 6 | 5,040,224 (`328,544`) | 6,713 | `dashdish-3`, `topwork-13`, `udriver-9` |
| #3 | `take-my-browser` | **2/8** | 25.0% | **556.1s** | **91** | **4** | **3,965,088** (`413,856`) | 8,854 | `topwork-13`, `udriver-9` |

### Per-Task Comparison

| Task | App | `take-my-browser` | `chrome-devtools-mcp` | `playwright-mcp` |
| :--- | :--- | :--- | :--- | :--- |
| `omnizon-9` | Omnizon | FAIL (`46.2s`, `7c`, `0e`) | FAIL (`43.3s`, `11c`, `0e`) | FAIL (`43.3s`, `9c`, `0e`) |
| `dashdish-3` | Dashdish | TIMEOUT (`90.0s`, `10c`, `1e`) | **PASS** (`73.2s`, `13c`, `0e`) | **PASS** (`59.9s`, `14c`, `0e`) |
| `gomail-5` | Gomail | FAIL (`70.4s`, `12c`, `1e`) | **PASS** (`68.2s`, `10c`, `0e`) | FAIL (`78.5s`, `15c`, `0e`) |
| `gocalendar-4` | Gocalendar | FAIL (`59.2s`, `12c`, `0e`) | TIMEOUT (`90.0s`, `20c`, `1e`) | FAIL (`75.9s`, `38c`, `2e`) |
| `opendining-17` | Opendining | TIMEOUT (`90.0s`, `15c`, `1e`) | TIMEOUT (`90.0s`, `34c`, `3e`) | TIMEOUT (`90.0s`, `38c`, `2e`) |
| `staynb-6` | Staynb | FAIL (`77.4s`, `14c`, `1e`) | TIMEOUT (`90.0s`, `59c`, `1e`) | TIMEOUT (`90.0s`, `48c`, `2e`) |
| `topwork-13` | Topwork | **PASS** (`56.9s`, `9c`, `0e`) | TIMEOUT (`90.0s`, `21c`, `0e`) | **PASS** (`57.4s`, `25c`, `0e`) |
| `udriver-9` | Udriver | **PASS** (`66.0s`, `12c`, `0e`) | **PASS** (`48.6s`, `14c`, `0e`) | **PASS** (`90.0s`*, `19c`, `0e`) |

*\*`playwright-mcp / udriver-9` completed the UI booking (`eval=SUCCESS`) right as the `90.0s` process timeout triggered.*

### Wave 6 Progression (`take-my-browser` — `gpt-6.1-terra`, Sterile `CODEX_HOME`)

After Wave 6 fixes (cross-realm `RegExp`/`Error` in `browser_run` VM, isolated-world `suggestCandidates`, `page.snapshot()` `[ref=N]` refs, interactive repeated-card collapsing, and suppressed double-state dumps; unit tests `185 pass, 0 fail`), `take-my-browser` climbed from **`2/8` -> `3/8`** ([real-bench-v2-wave6.md](file:///Users/xuannguyen/.gemini/antigravity-cli/brain/b7a89b63-7f5f-4254-8142-e58541cfbeb3/scratch/real-bench-v2-wave6.md)), tying both competitors on pass rate while cutting tool calls by **`38–46%`** and `uncached` tokens by **`10.7%`**:

| Version (`gpt-6.1-terra`) | Passed | Total Wall | Browser Calls | Tool Errors | Input Tokens (`Uncached`) | Passed Tasks |
| :--- | :---: | ---: | ---: | ---: | ---: | :--- |
| `take-my-browser` (Wave 5) | `2/8` (`25.0%`) | `556.1s` | `91` | `4` | `3,965,088` (`413,856`) | `topwork-13`, `udriver-9` |
| `take-my-browser` (**Wave 6**) | **`3/8` (`37.5%`)** | `605.3s` | `112` | **`3`** | `4,409,404` (**`369,596`**) | **`dashdish-3` (`62.2s`), `topwork-13` (`52.8s`), `udriver-9` (`76.9s`)** |

## Free OpenCode 2 CLI Head-to-Head (`opencode/beam-free`, `24` Trials)

Raw outputs: [real-bench-v2-beam-free-3way.md](file:///Users/xuannguyen/.gemini/antigravity-cli/brain/b7a89b63-7f5f-4254-8142-e58541cfbeb3/scratch/real-bench-v2-beam-free-3way.md) & [real-bench-v2-beam-free-3way.json](file:///Users/xuannguyen/.gemini/antigravity-cli/brain/b7a89b63-7f5f-4254-8142-e58541cfbeb3/scratch/real-bench-v2-beam-free-3way.json) (Wave 6b build, `cost: 0`, `injectedOwnSkill: false`, `cheatedShell = 0` across all 24 trials).

| Rank | Competitor | Passed | Pass Rate | Total Wall | Browser Calls | Tool Errors | Input Tokens (`Uncached`) | Output Tokens | Passed Tasks |
| ---: | :--- | :---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| #1 | `playwright-mcp` | **1/8** | 12.5% | 719.6s | 254 | 13 | 4,513,333 (`1,294,005`) | 23,089 | `dashdish-3` (`89.3s`) |
| #2 | `take-my-browser` (Wave 6b) | **1/8** | 12.5% | **700.1s** | **83** | 14 | **1,692,397** (`834,029`) | **19,619** | `topwork-13` (`69.8s`) |
| #3 | `chrome-devtools-mcp` | **0/8** | 0.0% | 707.4s | 216 | **4** | 5,206,690 (`1,292,322`) | 23,877 | — |

- Under a weaker free model (`opencode/beam-free`) with strict `90s` per-task wall limits, `take-my-browser` tied `#1` on accuracy (**`1/8`** vs `playwright-mcp` `1/8` and `chrome-devtools-mcp` `0/8`) while reducing browser calls by **`61.6%–67.3%`** (`83` vs `216`/`254`) and total input tokens by **`62.5%–67.5%`** (`1.69M` vs `4.51M`/`5.21M`).

## Key Engineering Takeaways

1. **Speed, call compression, and total token efficiency still favor `take-my-browser`**: Across the 8-task suite, `take-my-browser` had the lowest wall time (`556.1s` vs `584.9s` / `593.4s`), **50–56% fewer browser tool calls** (`91` vs `182` / `206`), fewest tool errors (`4` vs `5` / `6`), and **21–25% fewer total input tokens** (`3.97M` vs `5.04M` / `5.31M`).
2. **Why `take-my-browser` trailed on pass count (`2/8` vs `3/8`) in sterile `SKILL.md`-off mode**:
   - On unfamiliar full-stack React clones without prior DOM knowledge, `gpt-6.1-terra` leaned almost exclusively on multi-action `browser_run` scripts (`10/10` on `dashdish-3`, `12/12` on `gocalendar-4`, `14/14` on `staynb-6`, `7/7` on `omnizon-9`).
   - That generated **higher uncached input (`413,856`) and output tokens (`8,854`)** and caused whole-script retries/timeouts whenever an assumed selector missed in an unknown app (`dashdish-3` timed out at `90.0s`), whereas `chrome-devtools-mcp` / `@playwright/mcp` forced atomic `snapshot -> click(uid/ref)` steps that succeeded on `dashdish-3` and `gomail-5`.
   - Next natural optimization target: steer `compact` profile tool hints so agents use `browser_get_state` / `browser_locator_click` or short `browser_batch` steps first on unfamiliar apps instead of blind monolithic `browser_run` blocks.

## Re-run Command

```bash
node mcp-server/bench/arena/real-bench-runner.mjs \
  --targets take-my-browser,chrome-devtools-mcp,playwright-mcp \
  --tasks omnizon-9,dashdish-3,gomail-5,gocalendar-4,opendining-17,staynb-6,topwork-13,udriver-9 \
  --timeout-ms 90000 \
  --out /tmp/real-bench-v2-report.md
```
