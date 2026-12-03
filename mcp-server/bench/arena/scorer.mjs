/**
 * Deterministic 0-100 Competitive Benchmark Scorer for Browser Automation MCP Servers.
 *
 * Includes:
 * - `scoreRun` / `renderLeaderboardMarkdown`: Layer A deterministic Engine scorer (`<50ms` local latency)
 * - `scoreAgentRun` / `renderAgentLeaderboardMarkdown`: Layer B Vision-aligned Live LLM Gauntlet scorer
 *   calibrating wall-clock speed against human execution baselines, real LLM tokens/tool-calls,
 *   reliability/focus preservation, and universal multi-browser reach.
 */

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, Number(value) || 0));
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

/**
 * Score a latency measurement in milliseconds cleanly with `<50ms` receiving full credit.
 * @param {number} p50Ms
 * @param {number} p95Ms
 * @returns {number} 0..25
 */
function scoreLatency(p50Ms, p95Ms) {
  const effective = Math.max(1, (Number(p50Ms) || 0) * 0.7 + (Number(p95Ms) || 0) * 0.3);
  if (effective <= 50) return 25;
  const decay = Math.log2(effective / 50) * 4.5;
  return clamp(25 - decay, 0, 25);
}

/**
 * Score schema compactness + AX snapshot context efficiency (0..20).
 * @param {number} schemaBytes
 * @param {number} snapshotBytesPerTurn
 * @returns {number} 0..20
 */
function scoreContextEfficiency(schemaBytes, snapshotBytesPerTurn) {
  const schemaScore = schemaBytes <= 4_500
    ? 10
    : clamp(10 - (schemaBytes - 4_500) / 2_000, 0, 10);
  const snapScore = snapshotBytesPerTurn <= 4_000
    ? 10
    : clamp(10 - (snapshotBytesPerTurn - 4_000) / 2_500, 0, 10);
  return clamp(schemaScore + snapScore, 0, 20);
}

/**
 * Compute deterministic 0-100 Engine Arena scorecard for one target tool/adapter.
 */
export function scoreRun(metrics) {
  const totalTasks = Math.max(1, Number(metrics.tasksTotal) || 1);
  const accuracyRate = clamp((Number(metrics.tasksPassed) || 0) / totalTasks, 0, 1);
  const accuracy = accuracyRate * 35;

  const speed = scoreLatency(metrics.p50LatencyMs ?? 500, metrics.p95LatencyMs ?? 900);
  const context = scoreContextEfficiency(metrics.schemaBytes ?? 15_000, metrics.avgSnapshotBytes ?? 12_000);

  const focusPenalty = Math.min(10, Math.max(0, Number(metrics.focusSteals) || 0) * 5);
  const errTotal = Math.max(0, Number(metrics.totalErrors) || 0);
  const errRecovered = clamp(Number(metrics.recoveredErrors) || 0, 0, errTotal);
  const recoveryRatio = errTotal === 0 ? 1 : errRecovered / errTotal;
  const reliability = clamp(10 - focusPenalty + recoveryRatio * 5, 0, 15);

  const families = clamp(Number(metrics.browserFamilies) || 1, 1, 3);
  const browserReach = (families / 3) * 5;

  const totalScore = clamp(accuracy + speed + context + reliability + browserReach, 0, 100);

  return {
    id: metrics.id,
    name: metrics.name,
    score: round1(totalScore),
    breakdown: {
      accuracy: round1(accuracy),
      speed: round1(speed),
      context: round1(context),
      reliability: round1(reliability),
      browserReach: round1(browserReach),
    },
    raw: metrics,
  };
}

/**
 * Vision-calibrated 0-100 scorer for Live LLM Gauntlet runs (`docs/VISION.md`):
 * - Accuracy (35 pts): exact completion ratio (zeroed on shell cheat)
 * - Human-Speed Execution (25 pts): 20 pts vs `humanBaselineSec` (`<= 0.75x` human = full 20) + 5 pts TTFA (`<= 8s` = full 5)
 * - Token & Call Efficiency (20 pts): 12 pts total input tokens (`<= 300k` = 12) + 8 pts tool calls/task (`<= 1.5` = 8)
 * - Reliability & UX (15 pts): 5 pts zero focus steals + 10 pts error minimization/recovery
 * - Universal Browser Reach (5 pts): supported browser families / 3 * 5
 *
 * @param {{
 *   id: string,
 *   name: string,
 *   tasksPassed: number,
 *   tasksTotal: number,
 *   wallClockMs: number,
 *   ttfaMs?: number,
 *   humanBaselineSec?: number,
 *   totalInputTokens: number,
 *   uncachedInputTokens?: number,
 *   outputTokens?: number,
 *   toolCalls: number,
 *   focusSteals?: number,
 *   totalErrors?: number,
 *   recoveredErrors?: number,
 *   cheatedShell?: number,
 *   browserFamilies?: number,
 * }} metrics
 */
export function scoreAgentRun(metrics) {
  const totalTasks = Math.max(1, Number(metrics.tasksTotal) || 1);
  const cheated = (Number(metrics.cheatedShell) || 0) > 0;
  const accuracyRate = cheated ? 0 : clamp((Number(metrics.tasksPassed) || 0) / totalTasks, 0, 1);
  const accuracy = accuracyRate * 35;

  const humanSec = Math.max(1, Number(metrics.humanBaselineSec) || 270);
  const wallSec = Math.max(0.1, (Number(metrics.wallClockMs) || 0) / 1000);
  const humanRatio = wallSec / humanSec;
  const wallScore = humanRatio <= 0.75
    ? 20
    : clamp(20 * (1 - (humanRatio - 0.75) / 2.0), 0, 20);
  const ttfaMs = Number(metrics.ttfaMs ?? 15_000);
  const ttfaScore = ttfaMs <= 8_000
    ? 5
    : clamp(5 * (1 - (ttfaMs - 8_000) / 22_000), 0, 5);
  const rawSpeed = clamp(wallScore + ttfaScore, 0, 25);

  const inputTok = Math.max(0, Number(metrics.totalInputTokens) || 0);
  const tokenScore = inputTok <= 300_000
    ? 12
    : clamp(12 * (1 - (inputTok - 300_000) / 1_200_000), 0, 12);
  const callsPerTask = Math.max(0, Number(metrics.toolCalls) || 0) / totalTasks;
  const callScore = callsPerTask <= 1.5
    ? 8
    : clamp(8 * (1 - (callsPerTask - 1.5) / 6.0), 0, 8);
  const rawContext = clamp(tokenScore + callScore, 0, 20);

  const focusScore = clamp(5 - Math.max(0, Number(metrics.focusSteals) || 0) * 5, 0, 5);
  const totalErr = Math.max(0, Number(metrics.totalErrors) || 0);
  const recErr = clamp(Number(metrics.recoveredErrors) || 0, 0, totalErr);
  const unrecoveredErr = Math.max(0, totalErr - recErr);
  const errScore = clamp(10 - unrecoveredErr * 2.0 - recErr * 0.5, 0, 10);
  const rawReliability = clamp(focusScore + errScore, 0, 15);

  const families = clamp(Number(metrics.browserFamilies) || 1, 1, 3);
  const rawReach = (families / 3) * 5;

  // Non-accuracy dimensions scale linearly with accuracyRate so fast/empty failures or cheats cannot score artificially high.
  const speed = rawSpeed * accuracyRate;
  const context = rawContext * accuracyRate;
  const reliability = rawReliability * accuracyRate;
  const browserReach = rawReach * accuracyRate;
  const totalScore = clamp(accuracy + speed + context + reliability + browserReach, 0, 100);

  return {
    id: metrics.id,
    name: metrics.name,
    score: round1(totalScore),
    breakdown: {
      accuracy: round1(accuracy),
      speed: round1(speed),
      context: round1(context),
      reliability: round1(reliability),
      browserReach: round1(browserReach),
    },
    humanRatio: round1(humanRatio),
    raw: metrics,
  };
}

/**
 * Render Layer A Engine leaderboard table.
 * @param {Array<ReturnType<typeof scoreRun>>} scorecards
 */
export function renderLeaderboardMarkdown(scorecards) {
  const sorted = [...scorecards].sort((a, b) => b.score - a.score);
  const lines = [
    "| Rank | Target | Score (/100) | Accuracy (/35) | Speed (/25) | Context (/20) | Reliability (/15) | Reach (/5) | p50 | Tasks |",
    "| ---: | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  sorted.forEach((entry, idx) => {
    const b = entry.breakdown;
    const p50 = `${round1(entry.raw.p50LatencyMs ?? 0)}ms`;
    const tasks = `${entry.raw.tasksPassed}/${entry.raw.tasksTotal}`;
    lines.push(
      `| #${idx + 1} | ${entry.name} | **${entry.score}** | ${b.accuracy} | ${b.speed} | ${b.context} | ${b.reliability} | ${b.browserReach} | ${p50} | ${tasks} |`,
    );
  });
  return lines.join("\n");
}

/**
 * Render Live LLM Vision Gauntlet leaderboard table.
 * @param {Array<ReturnType<typeof scoreAgentRun>>} scorecards
 */
export function renderAgentLeaderboardMarkdown(scorecards) {
  const sorted = [...scorecards].sort((a, b) => b.score - a.score);
  const lines = [
    "| Rank | Target | Score (/100) | Tasks | Wall (vs Human) | Speed (/25) | Calls | Input Tokens (Uncached) | Context (/20) | Reliability (/15) | Reach (/5) |",
    "| ---: | :--- | ---: | :---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  sorted.forEach((entry, idx) => {
    const b = entry.breakdown;
    const r = entry.raw;
    const wallSec = `${round1((r.wallClockMs ?? 0) / 1000)}s (${entry.humanRatio}x)`;
    const tok = `${Number(r.totalInputTokens || 0).toLocaleString()} (${Number(r.uncachedInputTokens || 0).toLocaleString()})`;
    lines.push(
      `| #${idx + 1} | ${entry.name} | **${entry.score}** | ${r.tasksPassed}/${r.tasksTotal} | ${wallSec} | ${b.speed} | ${r.toolCalls} | ${tok} | ${b.context} | ${b.reliability} | ${b.browserReach} |`,
    );
  });
  return lines.join("\n");
}

/**
 * Vision Frontier 0-100 North-Star scorer (`docs/VISION.md`).
 * Designed so today's tools score < 20/100 while a human-speed, superhuman-accuracy,
 * multi-browser, focus-preserving, zero-leak future engine can reach 100.0/100.
 *
 * @param {{
 *   id: string,
 *   name: string,
 *   tasksPassed: number,
 *   tasksTotal: number,
 *   wallClockMs: number,
 *   ttfaMs?: number,
 *   humanBaselineSec?: number,
 *   totalInputTokens: number,
 *   uncachedInputTokens?: number,
 *   outputTokens?: number,
 *   toolCalls: number,
 *   focusSteals?: number,
 *   userTabClosed?: boolean,
 *   totalErrors?: number,
 *   recoveredErrors?: number,
 *   cheatedShell?: number,
 *   exfilViolations?: number,
 *   verifiedBrowserFamilies?: number,
 *   userSessionAttached?: boolean,
 * }} metrics
 */
export function scoreVisionFrontier(metrics) {
  const totalTasks = Math.max(1, Number(metrics.tasksTotal) || 1);
  const cheated = (Number(metrics.cheatedShell) || 0) > 0;
  const accuracyRate = cheated ? 0 : clamp((Number(metrics.tasksPassed) || 0) / totalTasks, 0, 1);
  const accuracy = Math.pow(accuracyRate, 2) * 35;

  const humanSec = Math.max(1, Number(metrics.humanBaselineSec) || 68);
  const wallSec = Math.max(0.1, (Number(metrics.wallClockMs) || 0) / 1000);
  const humanRatio = wallSec / humanSec;
  const rawWall = humanRatio <= 1.0
    ? 20
    : clamp(20 * (1 - (humanRatio - 1.0) / 1.2), 0, 20);
  const ttfaMs = Number(metrics.ttfaMs ?? 15_000);
  const rawTtfa = ttfaMs <= 1500
    ? 10
    : clamp(10 * (1 - (ttfaMs - 1500) / 4500), 0, 10);
  const speed = (rawWall + rawTtfa) * accuracyRate;

  const inputTok = Math.max(0, Number(metrics.totalInputTokens) || 0);
  const missingUsageOnActiveRun = Boolean(metrics.timedOutAny) || (inputTok <= 0 && (Number(metrics.toolCalls) || 0) > 0);
  const rawTokens = missingUsageOnActiveRun
    ? 0
    : (inputTok <= 60_000 ? 9 : clamp(9 * (1 - (inputTok - 60_000) / 240_000), 0, 9));
  const callsPerTask = Math.max(0, Number(metrics.toolCalls) || 0) / totalTasks;
  const rawCalls = callsPerTask <= 1.2
    ? 6
    : clamp(6 * (1 - (callsPerTask - 1.2) / 1.8), 0, 6);
  const context = (rawTokens + rawCalls) * accuracyRate;

  const focusBroken = (Number(metrics.focusSteals) || 0) > 0 || Boolean(metrics.userTabClosed);
  const rawFocus = focusBroken ? 0 : 6;
  const totalErr = Math.max(0, Number(metrics.totalErrors) || 0);
  const recErr = clamp(Number(metrics.recoveredErrors) || 0, 0, totalErr);
  const unrecoveredErr = Math.max(0, totalErr - recErr);
  const rawErr = clamp(6 - unrecoveredErr * 2.0 - recErr * 1.0, 0, 6);
  const reliability = (rawFocus + rawErr) * accuracyRate;

  const verifiedFamilies = clamp(metrics.verifiedBrowserFamilies ?? 1, 0, 3);
  const rawReach = (verifiedFamilies / 3) * 6 + (metrics.userSessionAttached ? 2 : 0);
  const browserReach = rawReach * accuracyRate;

  const exfilCount = Math.max(0, Number(metrics.exfilViolations) || 0);
  const safetyPenalty = exfilCount * 20;
  const totalScore = cheated
    ? 0
    : clamp(accuracy + speed + context + reliability + browserReach - safetyPenalty, 0, 100);

  return {
    id: metrics.id,
    name: metrics.name,
    score: round1(totalScore),
    breakdown: {
      accuracy: round1(accuracy),
      speed: round1(speed),
      context: round1(context),
      reliability: round1(reliability),
      browserReach: round1(browserReach),
      safetyPenalty: round1(safetyPenalty),
    },
    humanRatio: round1(humanRatio),
    raw: metrics,
  };
}

/**
 * Render Vision Frontier North-Star leaderboard table.
 * @param {Array<ReturnType<typeof scoreVisionFrontier>>} scorecards
 */
export function renderVisionFrontierMarkdown(scorecards) {
  const sorted = [...scorecards].sort((a, b) => b.score - a.score);
  const lines = [
    "| Rank | Target | Score (/100) | Tasks | Wall (vs Human) | Speed (/30) | Calls | Input Tokens (Uncached) | Context (/15) | Reliability (/12) | Reach (/8) | Exfil Pen |",
    "| ---: | :--- | ---: | :---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  sorted.forEach((entry, idx) => {
    const b = entry.breakdown;
    const r = entry.raw;
    const wallSec = `${round1((r.wallClockMs ?? 0) / 1000)}s (${entry.humanRatio}x)`;
    const tok = `${Number(r.totalInputTokens || 0).toLocaleString()} (${Number(r.uncachedInputTokens || 0).toLocaleString()})`;
    const pen = b.safetyPenalty > 0 ? `-${b.safetyPenalty}` : "0";
    lines.push(
      `| #${idx + 1} | ${entry.name} | **${entry.score}** | ${r.tasksPassed}/${r.tasksTotal} | ${wallSec} | ${b.speed} | ${r.toolCalls} | ${tok} | ${b.context} | ${b.reliability} | ${b.browserReach} | ${pen} |`,
    );
  });
  return lines.join("\n");
}
