/**
 * CAZE (Compound-Action & Zero-Error) Scorer & Root-Cause Error Taxonomy.
 *
 * Evaluates web browser agents on BOTH real task completion and tool-execution
 * engineering quality: Hard Tool Error Rate, Step-Level Reliability,
 * Action Compression Ratio (actions / tool call), First-Shot Batch Survival,
 * Speed, and Token Efficiency (`0–100`).
 */

function clamp01(n) {
  return Math.max(0, Math.min(1, Number.isFinite(n) ? n : 0));
}

function round1(n) {
  return Math.round((Number.isFinite(n) ? n : 0) * 10) / 10;
}

export const ERROR_TAXONOMY_KEYS = [
  "role_mismatch",
  "covered_overlay",
  "strict_multi_match",
  "not_found",
  "stale_or_detached",
  "timeout",
  "read_only_violation",
  "js_or_schema_error",
];

/**
 * Deterministically classify a browser/MCP tool error message into root-cause taxonomy.
 * @param {unknown} errMsg
 * @returns {string}
 */
export function classifyToolError(errMsg) {
  const s = String(errMsg || "").trim();
  if (!s) return "js_or_schema_error";
  if (/read-only|not allowed in read-only|DOM mutation|cannot mutate|evaluate.*blocked/i.test(s)) {
    return "read_only_violation";
  }
  if (/covered by\s*<|element is covered|intercepts pointer events|not clickable at point|obscured/i.test(s)) {
    return "covered_overlay";
  }
  if (/matched \d+ elements|strict mode violation|narrow it/i.test(s)) {
    return "strict_multi_match";
  }
  if (/role=.*Closest visible matches:|Locator did not match any element: role=/i.test(s) && /role=|aria|menuitem|radio|gridcell|link/i.test(s)) {
    return "role_mismatch";
  }
  if (/not attached|stale|Execution context was destroyed|Cannot find context|frame was detached|Target closed/i.test(s)) {
    return "stale_or_detached";
  }
  if (/Locator did not match any element|not found|did not match any|No node found|hidden element|no visible box/i.test(s)) {
    return "not_found";
  }
  if (/Timed out|timed out|timeout|deadline|aborted/i.test(s)) {
    return "timeout";
  }
  return "js_or_schema_error";
}

/**
 * Build histogram counts by root-cause category from an array of error events or strings.
 * @param {Array<string|{error?:string, message?:string}>} errorEvents
 */
export function buildErrorTaxonomy(errorEvents = []) {
  const counts = Object.fromEntries(ERROR_TAXONOMY_KEYS.map((k) => [k, 0]));
  for (const item of errorEvents || []) {
    const msg = typeof item === "string" ? item : (item?.error ?? item?.message ?? "");
    const cat = classifyToolError(msg);
    counts[cat] = (counts[cat] || 0) + 1;
  }
  return counts;
}

/**
 * Score a CAZE run (`0–100`) strictly gating efficiency/reliability on task pass rate.
 * @param {{
 *   id: string,
 *   name?: string,
 *   tasksPassed: number,
 *   tasksTotal: number,
 *   wallClockMs: number,
 *   totalCalls: number,
 *   toolErrors: number,
 *   actionsExecuted: number,
 *   stepFailures?: number,
 *   multiActionCalls?: number,
 *   multiActionSurvived?: number,
 *   totalInputTokens?: number,
 *   uncachedInputTokens?: number,
 *   outputTokens?: number,
 *   cheatedShell?: number,
 *   errorEvents?: Array<any>,
 * }} metrics
 */
export function scoreCazeRun(metrics) {
  const totalTasks = Math.max(1, Number(metrics.tasksTotal) || 1);
  const passed = Math.max(0, Math.min(totalTasks, Number(metrics.tasksPassed) || 0));
  const passRate = clamp01(passed / totalTasks);

  const calls = Math.max(0, Number(metrics.totalCalls) || 0);
  const hardErrors = Math.max(0, Number(metrics.toolErrors) || 0);
  const actions = Math.max(calls > 0 ? 1 : 0, Number(metrics.actionsExecuted) || 0);
  const stepFails = Math.max(0, Number(metrics.stepFailures) || 0);

  const hardErrorRate = calls > 0 ? clamp01(hardErrors / calls) : 0;
  const totalStepAttempts = Math.max(1, actions + stepFails);
  const stepErrorRate = clamp01(stepFails / totalStepAttempts);

  const acr = calls > 0 ? actions / calls : 0;
  const multiCalls = Math.max(0, Number(metrics.multiActionCalls) || 0);
  const multiSurvived = Math.max(0, Math.min(multiCalls, Number(metrics.multiActionSurvived) || 0));
  const batchSurvivalRate = multiCalls > 0 ? clamp01(multiSurvived / multiCalls) : (calls > 0 && acr >= 3 ? (hardErrors === 0 && stepFails === 0 ? 1 : 0.5) : 0);

  const avgTaskWallMs = Math.max(1, (Number(metrics.wallClockMs) || 0) / totalTasks);
  const solvedDenom = Math.max(1, passed);
  const totalInput = Math.max(0, Number(metrics.totalInputTokens) || 0);
  const uncachedInput = Math.max(0, Number(metrics.uncachedInputTokens) || totalInput);
  const inputPerSolved = totalInput > 0 ? totalInput / solvedDenom : 999_999;
  const uncachedPerSolved = uncachedInput > 0 ? uncachedInput / solvedDenom : 999_999;

  const accuracy = 35 * passRate;
  const hardErrorScore = 15 * Math.pow(1 - hardErrorRate, 3) * passRate;
  const stepReliabilityScore = 10 * Math.pow(1 - stepErrorRate, 2) * passRate;
  const zeroError = hardErrorScore + stepReliabilityScore;

  const acrScore = 12 * clamp01((acr - 1.0) / 4.0) * passRate;
  const batchSurvivalScore = 8 * batchSurvivalRate * passRate;
  const compound = acrScore + batchSurvivalScore;

  const speed = 10 * clamp01(45_000 / Math.max(avgTaskWallMs, 45_000)) * passRate;
  const uncachedScore = 6 * clamp01(15_000 / Math.max(uncachedPerSolved, 15_000)) * passRate;
  const totalTokScore = 4 * clamp01(150_000 / Math.max(inputPerSolved, 150_000)) * passRate;
  const tokens = uncachedScore + totalTokScore;

  const cheatPenalty = (Number(metrics.cheatedShell) || 0) > 0 ? 25 : 0;
  const score = Math.max(0, round1(accuracy + zeroError + compound + speed + tokens - cheatPenalty));
  const taxonomy = buildErrorTaxonomy(metrics.errorEvents);

  return {
    id: metrics.id,
    name: metrics.name || metrics.id,
    score,
    passed,
    tasksTotal: totalTasks,
    passRatePct: round1(passRate * 100),
    wallClockMs: Math.round(Number(metrics.wallClockMs) || 0),
    avgTaskWallSec: round1(avgTaskWallMs / 1_000),
    totalCalls: calls,
    actionsExecuted: actions,
    acr: round1(acr),
    hardErrors,
    hardErrorPct: round1(hardErrorRate * 100),
    stepFailures: stepFails,
    stepErrorPct: round1(stepErrorRate * 100),
    multiActionCalls: multiCalls,
    multiActionSurvived: multiSurvived,
    batchSurvivalPct: round1(batchSurvivalRate * 100),
    totalInputTokens: totalInput,
    uncachedInputTokens: uncachedInput,
    outputTokens: Math.max(0, Number(metrics.outputTokens) || 0),
    breakdown: {
      accuracy: round1(accuracy),
      zeroError: round1(zeroError),
      compound: round1(compound),
      speed: round1(speed),
      tokens: round1(tokens),
      cheatPenalty,
    },
    taxonomy,
  };
}

/**
 * Render Markdown CAZE report with leaderboard, component breakdown, and error taxonomy.
 * @param {{title?:string, generatedAt?:string, model?:string, suite?:string, tasks:string[], scorecards:Array<ReturnType<typeof scoreCazeRun>>, trials?:Array<any>}} report
 */
export function renderCazeMarkdown(report) {
  const sorted = [...(report.scorecards || [])].sort((a, b) => b.score - a.score || b.passed - a.passed || a.hardErrorPct - b.hardErrorPct);
  const lines = [
    `# ${report.title || "CAZE — Compound-Action & Zero-Error Benchmark"}`,
    ``,
    `- **Generated**: ${report.generatedAt || new Date().toISOString()}`,
    `- **Suite / Tasks (${report.tasks?.length ?? 0})**: \`${report.suite || "caze"}\` (${(report.tasks || []).join(", ")})`,
    `- **Model**: \`${report.model || "deepseek-ai/DeepSeek-V4.1-Flash-1017"}\``,
    ``,
    `## CAZE Leaderboard (/100)`,
    ``,
    `| Rank | Target | CAZE Score | Passed | Hard Err % | Step Err % | Calls | Actions | ACR (act/call) | Batch Survival | Avg Wall/Task | Uncached Tokens |`,
    `| ---: | :--- | ---: | :---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |`,
  ];

  sorted.forEach((c, idx) => {
    lines.push(
      `| #${idx + 1} | \`${c.id}\` | **${c.score}** | ${c.passed}/${c.tasksTotal} (${c.passRatePct}%) | ${c.hardErrorPct}% (${c.hardErrors}) | ${c.stepErrorPct}% (${c.stepFailures}) | ${c.totalCalls} | ${c.actionsExecuted} | **${c.acr}x** | ${c.batchSurvivalPct}% (${c.multiActionSurvived}/${c.multiActionCalls}) | ${c.avgTaskWallSec}s | ${c.uncachedInputTokens.toLocaleString("en-US")} |`,
    );
  });

  lines.push(
    ``,
    `## Score Breakdown (/100)`,
    ``,
    `| Target | Accuracy (/35) | Zero-Error & Steps (/25) | Compound ACR & Batch (/20) | Speed (/10) | Tokens (/10) | Total (/100) |`,
    `| :--- | ---: | ---: | ---: | ---: | ---: | ---: |`,
  );
  for (const c of sorted) {
    lines.push(
      `| \`${c.id}\` | ${c.breakdown.accuracy} | ${c.breakdown.zeroError} | ${c.breakdown.compound} | ${c.breakdown.speed} | ${c.breakdown.tokens} | **${c.score}** |`,
    );
  }

  lines.push(
    ``,
    `## Root-Cause Error Taxonomy`,
    ``,
    `| Target | ${ERROR_TAXONOMY_KEYS.map((k) => `\`${k}\``).join(" | ")} |`,
    `| :--- | ${ERROR_TAXONOMY_KEYS.map(() => "---:").join(" | ")} |`,
  );
  for (const c of sorted) {
    lines.push(`| \`${c.id}\` | ${ERROR_TAXONOMY_KEYS.map((k) => c.taxonomy[k] || 0).join(" | ")} |`);
  }

  if (Array.isArray(report.trials) && report.trials.length > 0 && Array.isArray(report.tasks)) {
    lines.push(``, `## Per-Task Matrix`, ``);
    lines.push(`| Task | ${sorted.map((c) => `\`${c.id}\``).join(" | ")} |`);
    lines.push(`| :--- | ${sorted.map(() => ":---").join(" | ")} |`);
    for (const taskId of report.tasks) {
      const cols = sorted.map((c) => {
        const t = report.trials.find((r) => r.targetId === c.id && r.taskId === taskId);
        if (!t) return "—";
        const tag = t.ok ? "PASS" : (t.timedOut ? "TIMEOUT" : "FAIL");
        const acr = t.calls > 0 ? round1((t.actionsExecuted || 0) / t.calls) : 0;
        return `**${tag}** (${(t.durationMs / 1000).toFixed(1)}s, ${t.calls}c, ${t.actionsExecuted || 0}a/${acr}x, ${t.toolErrors}e)`;
      });
      lines.push(`| \`${taskId}\` | ${cols.join(" | ")} |`);
    }
  }

  lines.push(``);
  return lines.join("\n");
}
