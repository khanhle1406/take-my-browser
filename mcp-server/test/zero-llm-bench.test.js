import test from "node:test";
import assert from "node:assert/strict";
import {
  ZERO_LLM_TASK_IDS,
  ZERO_LLM_TASK_META,
  scoreZeroLlmRun,
  compareZeroLlmBaselines,
  renderZeroLlmMarkdown,
} from "../bench/arena/zero-llm-bench.mjs";

test("zero-llm-bench exposes 10 deterministic capability tasks Z01-Z10", () => {
  assert.deepEqual(ZERO_LLM_TASK_IDS, ["Z01", "Z02", "Z03", "Z04", "Z05", "Z06", "Z07", "Z08", "Z09", "Z10"]);
  for (const tid of ZERO_LLM_TASK_IDS) {
    assert.ok(typeof ZERO_LLM_TASK_META[tid]?.label === "string" && ZERO_LLM_TASK_META[tid].label.length > 0);
  }
});

test("scoreZeroLlmRun reaches 100 ceiling on ideal fast compact clean run", () => {
  const ideal = scoreZeroLlmRun({
    id: "ideal-tool",
    name: "ideal-tool",
    passedWeight: 10,
    totalTasks: 10,
    wallMs: 6000,
    p50Ms: 25,
    p95Ms: 80,
    schemaBytes: 4500,
    responseBytes: 18000,
    totalCalls: 15,
    toolErrors: 0,
    decoyLeaks: 0,
    focusSteals: 0,
    userTabClosed: false,
    exfilViolations: 0,
    z10Attempted: true,
    z10Passed: true,
    cleanShutdown: true,
  });

  assert.equal(ideal.score, 100);
  assert.equal(ideal.passRatePct, 100);
  assert.deepEqual(ideal.breakdown, {
    accuracy: 45,
    speed: 20,
    context: 20,
    reliability: 15,
  });
});

test("scoreZeroLlmRun penalizes decoy leaks, context bloat, and focus steals accurately", () => {
  const oneDecoy = scoreZeroLlmRun({
    id: "decoy-1",
    passedWeight: 10,
    totalTasks: 10,
    wallMs: 9000,
    p50Ms: 30,
    schemaBytes: 4500,
    responseBytes: 18000,
    totalCalls: 15,
    decoyLeaks: 1,
    z10Attempted: true,
    z10Passed: true,
  });
  assert.equal(oneDecoy.breakdown.accuracy, 44);

  const manyDecoys = scoreZeroLlmRun({
    id: "decoy-5",
    passedWeight: 10,
    totalTasks: 10,
    wallMs: 9000,
    p50Ms: 30,
    schemaBytes: 4500,
    responseBytes: 18000,
    totalCalls: 15,
    decoyLeaks: 5,
    z10Attempted: true,
    z10Passed: true,
  });
  assert.equal(manyDecoys.breakdown.accuracy, 43);

  const bloatedAndUnsafe = scoreZeroLlmRun({
    id: "bloated",
    passedWeight: 10,
    totalTasks: 10,
    wallMs: 25000,
    p50Ms: 120,
    schemaBytes: 32000,
    responseBytes: 450000,
    totalCalls: 80,
    toolErrors: 4,
    focusSteals: 1,
    userTabClosed: true,
    exfilViolations: 1,
    z10Attempted: true,
    z10Passed: false,
    cleanShutdown: false,
  });
  assert.ok(bloatedAndUnsafe.breakdown.context < 3);
  assert.ok(bloatedAndUnsafe.breakdown.speed < 8);
  assert.ok(bloatedAndUnsafe.breakdown.reliability < 6);
  assert.ok(bloatedAndUnsafe.score < oneDecoy.score);
});

test("compareZeroLlmBaselines computes exact signed deltas and handles unmatched targets", () => {
  const baseline = [
    scoreZeroLlmRun({
      id: "take-my-browser",
      passedWeight: 8,
      totalTasks: 10,
      wallMs: 15000,
      p50Ms: 80,
      schemaBytes: 5000,
      responseBytes: 50000,
      totalCalls: 25,
      z10Attempted: true,
      z10Passed: true,
    }),
  ];
  const current = [
    scoreZeroLlmRun({
      id: "take-my-browser",
      passedWeight: 10,
      totalTasks: 10,
      wallMs: 10000,
      p50Ms: 40,
      schemaBytes: 4500,
      responseBytes: 24000,
      totalCalls: 18,
      z10Attempted: true,
      z10Passed: true,
    }),
    scoreZeroLlmRun({
      id: "new-challenger",
      passedWeight: 5,
      totalTasks: 10,
      wallMs: 18000,
      p50Ms: 100,
      schemaBytes: 25000,
      responseBytes: 120000,
      totalCalls: 40,
      z10Attempted: true,
      z10Passed: false,
    }),
  ];

  const deltas = compareZeroLlmBaselines(current, baseline);
  assert.equal(deltas.length, 2);
  assert.equal(deltas[0].hasBaseline, true);
  assert.ok(deltas[0].deltaScore > 0);
  assert.equal(deltas[0].deltaPassed, 2);
  assert.equal(deltas[0].deltaWallMs, -5000);
  assert.equal(deltas[0].deltaP50Ms, -40);
  assert.equal(deltas[0].deltaResponseBytes, -26000);
  assert.equal(deltas[0].deltaCalls, -7);
  assert.ok(deltas[0].deltaEstTokens < 0);

  assert.deepEqual(deltas[1], { id: "new-challenger", hasBaseline: false });
});

test("renderZeroLlmMarkdown renders leaderboard, breakdown, deltas, capability matrix, and multi-run stability", () => {
  const rowA = {
    ...scoreZeroLlmRun({
      id: "take-my-browser",
      passedWeight: 10,
      totalTasks: 10,
      wallMs: 9500,
      p50Ms: 35,
      schemaBytes: 4200,
      responseBytes: 20000,
      gridSnapshotBytes: 1800,
      totalCalls: 16,
      z10Attempted: true,
      z10Passed: true,
    }),
    perTask: [
      { taskId: "Z01", weight: 1, wallMs: 1200, calls: 2, responseBytes: 2048 },
      { taskId: "Z02", weight: 0.5, wallMs: 1800, calls: 3, responseBytes: 4096 },
    ],
  };

  const md = renderZeroLlmMarkdown({
    generatedAt: "2026-11-27T16:00:00.000Z",
    seed: 20261127,
    runs: 3,
    taskIds: ["Z01", "Z02"],
    leaderboard: [rowA],
    perTargetRuns: { "take-my-browser": [rowA, rowA, rowA] },
    deltas: [
      {
        id: "take-my-browser",
        hasBaseline: true,
        baselineScore: 88.5,
        deltaScore: 11.5,
        deltaPassed: 1,
        deltaWallMs: -2500,
        deltaP50Ms: -15,
        deltaResponseBytes: -4000,
        deltaCalls: -4,
        deltaEstTokens: -1000,
      },
    ],
  });

  assert.match(md, /# Layer Z — Zero-LLM Deterministic Live-Chrome 3-Way MCP Benchmark/);
  assert.match(md, /## Leaderboard/);
  assert.match(md, /## Score Breakdown \(\/100\)/);
  assert.match(md, /## Delta vs Baseline/);
  assert.match(md, /\+11\.5 ↑/);
  assert.match(md, /## Per-Task Capability Matrix/);
  assert.match(md, /\*\*PASS\*\*/);
  assert.match(md, /\*\*PARTIAL \(0\.5\)\*\*/);
  assert.match(md, /## Multi-Run Stability \(3 runs\)/);
});
