// Verification & adversarial counterexample suite for genesis/experiments/async-runtime-queue.
// Uses node:test + node:assert/strict (zero external dependencies, zero paid API calls).
//
// Provenance (per AGENTS.md):
// - Tests integration over unmodified creature-bootstrap-repair/sim.cjs,
//   creature-logos-integration-audit/adapter.cjs, and logos-creature-boundary/vm.cjs.
// - Original verification suite covering non-blocking tick progression, Compact isolation,
//   settlement-time re-verification, and minimal executable counterexamples CE-1 through CE-5.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  runExp0ZeroLatencyParity,
  runExp1DelayedWakeMatrix,
  runExp2WallClockAsync,
  runExp3CompactSleepIsolation,
  runExp4SettlementReverification,
  runCE1Stale,
  runCE2Late,
  runCE3FailedMissing,
  runCE4Duplicate,
  runCE5StopResume,
} = require("./experiments.cjs");
const {
  createRuntime,
  enterSleep,
  runDeterministic,
  verifyRuntimeInvariants,
} = require("./queue.cjs");
const {
  exp4RepairScenario,
  FORAGER_PY,
  createScriptedMockWorker,
} = require("./frozen_samples.cjs");
const {
  serializeCheckpoint,
  restoreCheckpoint,
  completeWorldDigest,
} = require("./checkpoint.cjs");

test("Exp 0: zero-latency parity matches adapter.runAdapted (1e39c8ce) and closes held-item-type digest blind spot", () => {
  const res = runExp0ZeroLatencyParity();
  assert.equal(res.adaptedFingerprint, "1e39c8ce");
  assert.equal(res.runtimeFingerprint, "1e39c8ce");
  assert.equal(res.fingerprintMatch, true);
  assert.equal(res.completeDigestMatch, true);
  assert.equal(res.simFingerprintHeldTypeBlindSpotConfirmed, true);
  assert.equal(res.completeDigestClosesBlindSpot, true);
  assert.equal(res.alive, 3);
  assert.equal(res.invariantsOk, true);
});

test("Exp 1: delayed Wake on one Creature never blocks World Tick or the other two Creatures", () => {
  const res = runExp1DelayedWakeMatrix();
  assert.equal(res.rows.length, 8);
  for (const row of res.rows) {
    assert.equal(row.invariantsOk, true);
    if (row.delayTicks >= 2) {
      assert.ok(
        row.ticksAdvancedWhileDelayed >= 1,
        `expected ticks to advance for ${row.scenario} delay=${row.delayTicks}`
      );
      assert.ok(
        row.peerActionsWhileDelayed >= 1,
        `expected peers to act for ${row.scenario} delay=${row.delayTicks}`
      );
    }
  }
});

test("Exp 2: real wall-clock async Promise delay advances ticks and peer actions while pending", async () => {
  const res = await runExp2WallClockAsync();
  assert.equal(res.totalTicks, 10);
  assert.ok(res.ticksAdvancedWhileAPending >= 2, `got ${res.ticksAdvancedWhileAPending}`);
  assert.ok(res.bActionsWhileAPending >= 1, `got ${res.bActionsWhileAPending}`);
  assert.ok(res.cActionsWhileAPending >= 1, `got ${res.cActionsWhileAPending}`);
  assert.ok(res.aActionsAfterReceipt >= 1, `got ${res.aActionsAfterReceipt}`);
  assert.ok(res.aWorkerElapsedMs >= 60, `got ${res.aWorkerElapsedMs}ms`);
  assert.equal(res.pendingTimersAfterDispose, 0);
  assert.equal(res.invariantsOk, true);
});

test("Exp 3: sleeping Creature with delayed/missing/malformed Compact never blocks peers or fabricates memory", () => {
  const res = runExp3CompactSleepIsolation();
  assert.equal(res.bcDigestIdenticalAcrossAllVariants, true);
  for (const v of res.variants) {
    assert.equal(v.invariantsOk, true);
    assert.equal(v.aCompactsDispatched, 1);
    assert.ok(v.aWaitsWhileAsync >= 1);
  }
  const byKey = Object.fromEntries(res.variants.map((v) => [v.variant, v]));
  assert.equal(byKey.delay_1.aMemoryVersion, 1);
  assert.equal(byKey.delay_3.aMemoryVersion, 1);
  assert.equal(byKey.missing_timeout.aMemoryVersion, 0);
  assert.equal(byKey.missing_timeout.aCompactStatus, "failed");
  assert.equal(byKey.malformed.aMemoryVersion, 0);
  assert.equal(byKey.malformed.aCompactStatus, "failed");

  // External wake stimulus during pending Compact preserves single call and applies valid receipt cleanly.
  assert.equal(res.interruptSubcheck.aCompactsDispatched, 1);
  assert.equal(res.interruptSubcheck.aMemoryVersion, 1);
  assert.equal(res.interruptSubcheck.aCompactStatus, "ok");
  assert.equal(res.interruptSubcheck.invariantsOk, true);
});

test("Exp 4: settlement-time re-verification rejects revoked grants, depleted bushes, snatched items, and arbitrates live contention", () => {
  const res = runExp4SettlementReverification();
  assert.equal(res.grantRevokedMidFlight.ok, true);
  assert.equal(res.grantRevokedMidFlight.reason, "unauthorized");
  assert.equal(res.grantRevokedMidFlight.energySpent, 0);
  assert.equal(res.bushDepletedMidFlight.ok, true);
  assert.equal(res.bushDepletedMidFlight.reason, "depleted");
  assert.equal(res.groundItemSnatchedMidFlight.ok, true);
  assert.equal(res.groundItemSnatchedMidFlight.reason, "unavailable");
  assert.equal(res.liveContentionOnArrival.ok, true);
  assert.equal(res.liveContentionOnArrival.winners, 1);
  assert.equal(res.liveContentionOnArrival.losers, 1);
});

test("CE-1 (stale): rejects stale_epoch, stale_snapshot_lag, and stale_dead receipts", () => {
  const res = runCE1Stale();
  assert.equal(res.ok, true);
  assert.equal(res.staleEpochRejected, true);
  assert.equal(res.staleSnapshotLagRejected, true);
  assert.equal(res.staleDeadRejected, true);
});

test("CE-2 (late): expires timed-out jobs and rejects late_expired receipts without blocking peers", () => {
  const res = runCE2Late();
  assert.equal(res.ok, true);
  assert.equal(res.initialJobStatus, "expired");
  assert.ok(res.lateExpiredRejections >= 1);
  assert.equal(res.peersAlive, true);
});

test("CE-3 (failed/missing): handles transport error, compile error, malformed Compact, and silent drop timeout", () => {
  const res = runCE3FailedMissing();
  assert.equal(res.ok, true);
  assert.equal(res.transportErrorRecovered, true);
  assert.equal(res.compileErrorRecovered, true);
  assert.equal(res.malformedCompactPreservedMemory, true);
  assert.equal(res.silentDropBoundedRetries, true);
});

test("CE-4 (duplicate): deduplicates identical receiptId and rejects duplicate terminal jobId on wake and Compact", () => {
  const res = runCE4Duplicate();
  assert.equal(res.ok, true);
  assert.equal(res.compactDupRejected, true);
  assert.equal(res.compactMemoryVersion, 1);
  assert.equal(res.wakeDupRejected, true);
  assert.equal(res.wakeAcceptedCountB, 1);
});

test("CE-5 (stop/resume): real two-OS-process graceful pause/resume matches bit-for-bit; crash recovery bumps generation and rejects zombies", () => {
  const res = runCE5StopResume({ includeSubprocessTest: true });
  assert.equal(res.ok, true);
  assert.equal(res.usedSubprocesses, true);
  assert.equal(res.gracefulWorldDigestMatch, true);
  assert.equal(res.gracefulRuntimeDigestMatch, true);
  assert.equal(res.crashRecoveryGeneration, 2);
  assert.equal(res.zombieRejectedReason, "stale_generation");
  assert.equal(res.preCrashDuplicateRejectedReason, "duplicate");
  assert.ok(res.abortedOrphanedJobs.length >= 1);
});

test("Checkpoint integrity: tampered world digest fails closed and preserves sleeping/compact state on restore", () => {
  const worker = createScriptedMockWorker((job) =>
    job.kind === "compact"
      ? { delayTicks: 2 }
      : { delayTicks: 0, receiptOverrides: { source: FORAGER_PY, lang: "py" } }
  );
  const rt = createRuntime(exp4RepairScenario(), { worker, compactTimeoutTicks: 5 });
  runDeterministic(rt, {
    ticks: 2,
    hooks: {
      onTickStart: (state, tick) => {
        if (tick === 0) enterSleep(state, "C", "ckpt_test");
      },
    },
  });
  const ckpt = JSON.parse(JSON.stringify(serializeCheckpoint(rt)));
  const restored = restoreCheckpoint(ckpt, { recoveryPolicy: "preserve_inflight", worker });
  assert.equal(completeWorldDigest(restored.world), ckpt.digests.worldDigest);
  assert.equal(restored.creatures.get("C").mode, "sleeping");
  assert.equal(restored.creatures.get("C").compactStatus, "pending");
  assert.equal(verifyRuntimeInvariants(restored), true);

  // Tamper world body E and confirm sim.cjs:verifyInvariants fails closed on restore.
  const tamperedEnergy = JSON.parse(JSON.stringify(ckpt));
  tamperedEnergy.world.bodies[0][1].E += 1;
  assert.throws(
    () => restoreCheckpoint(tamperedEnergy, { recoveryPolicy: "preserve_inflight" }),
    /energy conservation/i
  );

  // Tamper world body grants (passes sim.cjs physical conservation) and confirm SHA-256 digest mismatch fails closed.
  const tamperedGrants = JSON.parse(JSON.stringify(ckpt));
  tamperedGrants.world.bodies[0][1].grants.harvest = false;
  assert.throws(
    () => restoreCheckpoint(tamperedGrants, { recoveryPolicy: "preserve_inflight" }),
    /digest mismatch/i
  );
});
