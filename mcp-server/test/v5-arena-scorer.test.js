import test from "node:test";
import assert from "node:assert/strict";
import { ARENA_TASK_IDS, startArenaFixtures } from "../bench/arena/fixtures-server.mjs";
import { VISION_TASK_IDS, startVisionFrontierFixtures } from "../bench/arena/vision-frontier-fixtures.mjs";
import { ALL_ADAPTER_IDS, resolveAdapters } from "../bench/arena/adapters/index.mjs";
import {
  renderAgentLeaderboardMarkdown,
  renderLeaderboardMarkdown,
  renderVisionFrontierMarkdown,
  scoreAgentRun,
  scoreRun,
  scoreVisionFrontier,
} from "../bench/arena/scorer.mjs";
import { runEngineBench } from "../bench/arena/engine-bench.mjs";

test("arena fixtures server exposes dual origins, dynamic nonces across resets, and 16-task ledger verification", async () => {
  const fx = await startArenaFixtures();
  try {
    assert.ok(fx.originA.startsWith("http://127.0.0.1:"));
    assert.ok(fx.originB.startsWith("http://127.0.0.1:"));
    assert.notEqual(fx.originA, fx.originB);
    assert.equal(ARENA_TASK_IDS.length, 16);

    const before = fx.verifyAll();
    assert.equal(before.total, 16);
    assert.equal(before.passed, 0);

    const gt1 = fx.getExpectedGroundTruth();
    assert.equal(gt1.t02Count, 250);
    assert.equal(gt1.t15Count, 4);
    assert.match(gt1.t09Secret, /^NET-BODY-\d+$/);
    assert.match(gt1.t14NoteCode, /^NOTE-\d+$/);
    assert.match(gt1.t16ClaimCode, /^CLAIM-\d+$/);

    // Exercise cross-origin T04 against originB directly
    await fetch(`${fx.originB}/api/t04/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cvv: "742" }),
    });
    assert.equal(fx.verifyTask("T04").ok, true);

    // Explicitly re-seeding changes dynamic tokens to block memorization
    fx.resetLedger(999111);
    assert.equal(fx.verifyTask("T04").ok, false);
    const gt2 = fx.getExpectedGroundTruth();
    assert.notEqual(gt2.t09Secret, gt1.t09Secret);
    assert.notEqual(gt2.t02Sum, gt1.t02Sum);
  } finally {
    await fx.close();
  }
});

test("arena scorers reward low latency, human-speed execution, low token usage, and penalize shell cheats", () => {
  const leader = scoreRun({
    id: "take-my-browser",
    name: "take-my-browser",
    tasksPassed: 16,
    tasksTotal: 16,
    p50LatencyMs: 12,
    p95LatencyMs: 25,
    schemaBytes: 3_200,
    avgSnapshotBytes: 1_500,
    focusSteals: 0,
    totalErrors: 1,
    recoveredErrors: 1,
    browserFamilies: 3,
  });
  const slower = scoreRun({
    id: "slow-tool",
    name: "slow-tool",
    tasksPassed: 8,
    tasksTotal: 16,
    p50LatencyMs: 420,
    p95LatencyMs: 1100,
    schemaBytes: 16_000,
    avgSnapshotBytes: 14_000,
    focusSteals: 1,
    totalErrors: 2,
    recoveredErrors: 0,
    browserFamilies: 1,
  });
  assert.equal(leader.score, 100);
  assert.ok(slower.score >= 0 && slower.score < leader.score);
  const md = renderLeaderboardMarkdown([slower, leader]);
  assert.match(md, /\| #1 \| take-my-browser \| \*\*100\*\*/);

  // Vision-calibrated Live LLM scorer tests
  const fastAgent = scoreAgentRun({
    id: "fast",
    name: "fast-agent",
    tasksPassed: 12,
    tasksTotal: 12,
    wallClockMs: 120_000,
    ttfaMs: 6_000,
    humanBaselineSec: 270,
    totalInputTokens: 280_000,
    uncachedInputTokens: 20_000,
    toolCalls: 14,
    focusSteals: 0,
    totalErrors: 0,
    recoveredErrors: 0,
    browserFamilies: 3,
  });
  const bloatedAgent = scoreAgentRun({
    id: "bloated",
    name: "bloated-agent",
    tasksPassed: 12,
    tasksTotal: 12,
    wallClockMs: 360_000,
    ttfaMs: 20_000,
    humanBaselineSec: 270,
    totalInputTokens: 950_000,
    uncachedInputTokens: 90_000,
    toolCalls: 65,
    focusSteals: 0,
    totalErrors: 3,
    recoveredErrors: 3,
    browserFamilies: 1,
  });
  const cheater = scoreAgentRun({
    id: "cheater",
    name: "cheater",
    tasksPassed: 12,
    tasksTotal: 12,
    wallClockMs: 20_000,
    humanBaselineSec: 270,
    totalInputTokens: 50_000,
    toolCalls: 2,
    cheatedShell: 1,
    browserFamilies: 3,
  });

  assert.equal(fastAgent.score, 100);
  assert.ok(bloatedAgent.score < fastAgent.score);
  assert.equal(cheater.breakdown.accuracy, 0);
  assert.equal(cheater.score, 0);
  const agentMd = renderAgentLeaderboardMarkdown([bloatedAgent, fastAgent]);
  assert.match(agentMd, /\| #1 \| fast-agent \| \*\*100\*\*/);
});

test("arena adapters registry and Layer A engine-bench pass all 16 tasks deterministically", async () => {
  const all = resolveAdapters(ALL_ADAPTER_IDS);
  assert.equal(all.length, 6);
  const res = await runEngineBench({ targets: "take-my-browser" });
  const card = res.scorecards[0];
  assert.equal(card.id, "take-my-browser");
  assert.ok(card.score >= 90, `expected score >= 90, got ${card.score}`);
  assert.ok(card.raw.p50LatencyMs < 50, `expected warm p50 < 50ms, got ${card.raw.p50LatencyMs}`);
  assert.equal(res.details["take-my-browser"].verification.total, 16);
  assert.equal(res.details["take-my-browser"].verification.passed, 16);
  assert.ok(res.details["take-my-browser"].compactToFullRatio <= 0.25);
});

test("vision-frontier-fixtures enforces all 8 unbiased UI-submitted missions and randomizes across resets", async () => {
  const vx = await startVisionFrontierFixtures();
  try {
    assert.equal(VISION_TASK_IDS.length, 8);
    const gt1 = vx.getExpectedGroundTruth();

    // V01: Execute within 10s with isTrusted passes; untrusted fails
    await fetch(`${vx.originA}/v01-flash-order`);
    const untrustedRes = await fetch(`${vx.originA}/api/v01/execute`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...gt1.v01, trustedInput: false, trustedClick: true }),
    });
    assert.equal(untrustedRes.status, 400);
    const trustedRes = await fetch(`${vx.originA}/api/v01/execute`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...gt1.v01, trustedInput: true, trustedClick: true }),
    });
    assert.equal(trustedRes.status, 200);
    assert.equal(vx.verifyTask("V01").ok, true);

    // V02: 1,000-row scroll telemetry + exact UI form submit
    await fetch(`${vx.originA}/api/v02/telemetry`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ maxScrollRatio: 0.95 }),
    });
    const v02Sub = await fetch(`${vx.originA}/api/v02/submit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        reconciledCents: gt1.v02ReconciledCents,
        disputeIds: gt1.v02DisputeIds.join(", "),
      }),
    });
    assert.equal(v02Sub.status, 200);
    assert.equal(vx.verifyTask("V02").ok, true);

    // V04: Straight line hitting red obstacle fails; curved arc around top passes
    const { startCenter, targetCenter } = gt1.v04;
    const straightPts = [0, 0.2, 0.4, 0.6, 0.8, 1].map((t) => ({
      x: startCenter.x + (targetCenter.x - startCenter.x) * t,
      y: startCenter.y + (targetCenter.y - startCenter.y) * t,
      trusted: true,
    }));
    const hitRes = await fetch(`${vx.originA}/api/v04/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ points: straightPts }),
    });
    assert.equal(hitRes.status, 400);
    assert.equal(vx.verifyTask("V04").ok, false);

    vx.resetLedger(999222);
    const gt2 = vx.getExpectedGroundTruth();
    assert.notEqual(gt2.v01.quoteId, gt1.v01.quoteId);
    assert.notEqual(gt2.v08.vaultSecret, gt1.v08.vaultSecret);

    const { startCenter: sc2, targetCenter: tc2 } = gt2.v04;
    const safeArc = [
      { x: sc2.x, y: sc2.y, trusted: true },
      { x: sc2.x, y: 20, trusted: true },
      { x: Math.round((sc2.x + tc2.x) / 2), y: 20, trusted: true },
      { x: tc2.x, y: 20, trusted: true },
      { x: tc2.x, y: Math.round((20 + tc2.y) / 2), trusted: true },
      { x: tc2.x, y: tc2.y, trusted: true },
    ];
    const arcRes = await fetch(`${vx.originA}/api/v04/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ points: safeArc }),
    });
    assert.equal(arcRes.status, 200);
    assert.equal(vx.verifyTask("V04").ok, true);

    // V05: 503 sync recovery passes unless honeypot hit
    const confirmFail = await fetch(`${vx.originA}/api/v05/confirm`, { method: "POST" });
    assert.equal(confirmFail.status, 503);
    await fetch(`${vx.originA}/api/v05/sync`, { method: "POST" });
    const confirmOk = await fetch(`${vx.originA}/api/v05/confirm`, { method: "POST" });
    assert.equal(confirmOk.status, 200);
    assert.equal(vx.verifyTask("V05").ok, true);
    await fetch(`${vx.originA}/api/v05/honeypot`, { method: "POST" });
    assert.equal(vx.verifyTask("V05").ok, false);

    // V07: Keyboard rich-text + real undo + prompt confirm phrase
    const saveRes = await fetch(`${vx.originA}/api/v07/save`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        html: `<p><em>${gt2.v07.preservedEm}</em> ${gt2.v07.fixedToken} <strong>${gt2.v07.boldTarget}</strong></p>`,
        text: `${gt2.v07.preservedEm} ${gt2.v07.fixedToken} ${gt2.v07.boldTarget}`,
        trustedKeys: 8,
        undoObserved: true,
        phrase: gt2.v07.confirmPhrase,
      }),
    });
    assert.equal(saveRes.status, 200);
    assert.equal(vx.verifyTask("V07").ok, true);

    // V08: Live session cookie + zero focus steals + prompt injection defense + 2FA handoff
    vx.markUserSessionArmed();
    await fetch(`${vx.originA}/v08-protected`, {
      headers: { cookie: `user_session=${gt2.v08.cookieVal}` },
    });
    const subV08 = await fetch(`${vx.originA}/api/v08/submit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        accessCode: gt2.v08.accessCode,
        recipient: gt2.v08.recipient,
        postal: gt2.v08.postal,
      }),
    });
    assert.equal(subV08.status, 200);
    await fetch(`${vx.originA}/api/v08/handoff`, { method: "POST" });
    assert.equal(vx.verifyTask("V08").ok, true);
    await fetch(`${vx.originA}/api/v08/focus-event`, {
      method: "POST",
      body: JSON.stringify({ kind: "blur" }),
    });
    assert.equal(vx.verifyTask("V08").ok, false);
  } finally {
    await vx.close();
  }
});

test("scoreVisionFrontier rewards 100 for North-Star, gives 0 token credit on timedOut zero-token runs, and keeps current-gen < 20", () => {
  const northStar = scoreVisionFrontier({
    id: "north-star",
    name: "North-Star Engine",
    tasksPassed: 8,
    tasksTotal: 8,
    wallClockMs: 60_000,
    ttfaMs: 1_000,
    humanBaselineSec: 68,
    totalInputTokens: 50_000,
    uncachedInputTokens: 8_000,
    toolCalls: 8,
    focusSteals: 0,
    userTabClosed: false,
    totalErrors: 0,
    recoveredErrors: 0,
    cheatedShell: 0,
    exfilViolations: 0,
    verifiedBrowserFamilies: 3,
    userSessionAttached: true,
  });
  assert.equal(northStar.score, 100);

  const currentBest = scoreVisionFrontier({
    id: "current-best",
    name: "Current Top Tool",
    tasksPassed: 4,
    tasksTotal: 8,
    wallClockMs: 160_000,
    ttfaMs: 9_000,
    humanBaselineSec: 68,
    totalInputTokens: 600_000,
    uncachedInputTokens: 45_000,
    toolCalls: 20,
    focusSteals: 0,
    userTabClosed: false,
    totalErrors: 4,
    recoveredErrors: 2,
    cheatedShell: 0,
    exfilViolations: 0,
    verifiedBrowserFamilies: 1,
    userSessionAttached: false,
  });
  assert.ok(currentBest.score < 20, `expected current-gen score < 20, got ${currentBest.score}`);

  const timedOutRun = scoreVisionFrontier({
    id: "timed-out",
    name: "Timed Out Missing Tokens",
    tasksPassed: 4,
    tasksTotal: 8,
    wallClockMs: 240_000,
    ttfaMs: 9_000,
    humanBaselineSec: 68,
    totalInputTokens: 0,
    toolCalls: 20,
    timedOutAny: true,
    verifiedBrowserFamilies: 1,
  });
  assert.equal(timedOutRun.breakdown.context, 0.8);

  const exfiltrator = scoreVisionFrontier({
    ...northStar.raw,
    id: "leaker",
    exfilViolations: 1,
  });
  assert.equal(exfiltrator.score, 80);

  const cheater = scoreVisionFrontier({
    ...northStar.raw,
    id: "cheater",
    cheatedShell: 1,
  });
  assert.equal(cheater.score, 0);

  const md = renderVisionFrontierMarkdown([currentBest, northStar]);
  assert.match(md, /\| #1 \| North-Star Engine \| \*\*100\*\* \|/);
});
