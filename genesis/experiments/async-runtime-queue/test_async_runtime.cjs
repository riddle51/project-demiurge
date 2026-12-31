// Verification & adversarial counterexample suite for genesis/experiments/async-runtime-queue
// (schema v2, post Astra independent audit of c0177507).
// Uses node:test + node:assert/strict (zero external dependencies, zero paid API calls).
//
// Provenance (per AGENTS.md):
// - Tests integration over unmodified creature-bootstrap-repair/sim.cjs,
//   creature-logos-integration-audit/adapter.cjs, and logos-creature-boundary/vm.cjs.
// - Original verification suite covering non-blocking tick progression, Compact isolation,
//   settlement-time re-verification, and minimal executable counterexamples CE-1 through CE-8.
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
  runCE6MidVmAliasingBoundary,
  runCE7WorldDigestConfigSensitivity,
  runCE8WorkerIsolationAndSyncBoundary,
  runAudit2b4bfa24InvertedChecks,
  runRecheck7be10070Checks,
  runBoundaryConvergenceChecks,
} = require("./experiments.cjs");
const {
  createRuntime,
  enterSleep,
  runDeterministic,
  verifyRuntimeInvariants,
} = require("./queue.cjs");
const {
  exp4RepairScenario,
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
      assert.ok(row.ticksAdvancedWhileDelayed >= 1);
      assert.ok(row.peerActionsWhileDelayed >= 1);
    }
  }
});

test("Exp 2: deferred wall-clock async Promise delay advances ticks and peer actions with zero sync submits", async () => {
  const res = await runExp2WallClockAsync();
  assert.equal(res.totalTicks, 10);
  assert.equal(res.deferredZeroSyncSubmits, true);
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
  assert.equal(byKey.malformed.aMemoryVersion, 0);
  assert.equal(byKey.malformed.aCompactStatus, "failed");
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

test("CE-1 (stale): rejects stale_epoch, missing_identity, stale_snapshot_lag, and stale_dead receipts", () => {
  const res = runCE1Stale();
  assert.equal(res.ok, true);
  assert.equal(res.staleEpochRejected, true);
  assert.equal(res.missingIdentityRejected, true);
  assert.equal(res.staleSnapshotLagRejected, true);
  assert.equal(res.staleDeadRejected, true);
});

test("CE-2 (late): expires timed-out jobs as unknown, quarantines, and rejects late_expired receipts", () => {
  const res = runCE2Late();
  assert.equal(res.ok, true);
  assert.equal(res.initialJobStatus, "expired_unknown");
  assert.equal(res.quarantinedAfterTimeout, true);
  assert.ok(res.lateExpiredRejections >= 1);
  assert.equal(res.peersAlive, true);
});

test("CE-3 (failed/missing): handles transport error, compile error, malformed Compact, and quarantined silent drop without auto-resend", () => {
  const res = runCE3FailedMissing();
  assert.equal(res.ok, true);
  assert.equal(res.transportErrorRecovered, true);
  assert.equal(res.compileErrorRecovered, true);
  assert.equal(res.malformedCompactPreservedMemory, true);
  assert.equal(res.silentDropNoAutoResend, true);
  assert.equal(res.reconciledAndRecovered, true);
});

test("CE-4 (duplicate): deduplicates scoped receiptKey and rejects duplicate terminal jobId on wake and Compact", () => {
  const res = runCE4Duplicate();
  assert.equal(res.ok, true);
  assert.equal(res.compactDupRejected, true);
  assert.equal(res.compactMemoryVersion, 1);
  assert.equal(res.wakeDupRejected, true);
  assert.equal(res.wakeAcceptedCountB, 1);
});

test("CE-5 (stop/resume): closes Astra P0-1 repeated crash collision, P0-2 naive rcpt counter reset, quarantine, and OS-process pause/resume", () => {
  const res = runCE5StopResume({ includeSubprocessTest: true });
  assert.equal(res.ok, true);
  assert.equal(res.p0RepeatedCrashOk, true);
  assert.notEqual(res.run1JobId, res.run2JobId);
  assert.equal(res.logicalIdempotencyKeyStable, true);
  assert.equal(res.crossRunHarvestRejectedReason, "stale_incarnation");
  assert.equal(res.run2BerriesHarvested, 0);
  assert.equal(res.p0NaiveWorkerCounterOk, true);
  assert.equal(res.acceptedAfterResetCounter, 6);
  assert.equal(res.oldReplayRejectedReason, "duplicate");
  assert.equal(res.quarantineOk, true);
  assert.equal(res.zombieRejectedReason, "stale_incarnation");
  assert.equal(res.usedSubprocesses, true);
  assert.equal(res.gracefulWorldDigestMatch, true);
  assert.equal(res.gracefulRuntimeDigestMatch, true);
});

test("CE-6 (P1-1 mid-VM aliasing): fails closed on live VM checkpoint instead of silently breaking aliasing", () => {
  const res = runCE6MidVmAliasingBoundary();
  assert.equal(res.ok, true);
  assert.equal(res.rejectedMidVm, true);
  assert.equal(res.hasDroppedLiveVms, true);
  assert.equal(res.preserveRefusedDropped, true);
  assert.equal(res.vmClearedOnStop, true);
});

test("CE-7 (P1-2 world digest): distinguishes halfLife, sliceCost, berryNutrition, conflictCounts, and held item types", () => {
  const res = runCE7WorldDigestConfigSensitivity();
  assert.equal(res.ok, true);
  assert.equal(res.halfLifeSensitive, true);
  assert.equal(res.sliceCostSensitive, true);
  assert.equal(res.berryNutritionSensitive, true);
  assert.equal(res.conflictCountsSensitive, true);
  assert.equal(res.heldItemTypeSensitive, true);
});

test("CE-8 (P1-3/P1-4 worker isolation): strictly passes 2 frozen args, isolates errors, and warns on slow sync submit", () => {
  const res = runCE8WorkerIsolationAndSyncBoundary();
  assert.equal(res.ok, true);
  assert.equal(res.argCountStrictlyTwo, true);
  assert.equal(res.requestFrozen, true);
  assert.equal(res.payloadFrozen, true);
  assert.deepEqual(res.leakedPrivilegedKeys, []);
  assert.equal(res.mutationThrew, true);
  assert.equal(res.submitErrorContained, true);
  assert.equal(res.syncWarnLogged, true);
});

test("Astra 2b4bfa24 inverted acceptance checks: all 5 audit cases pass rewritten criteria", () => {
  const res = runAudit2b4bfa24InvertedChecks();
  assert.equal(res.ok, true);
  assert.equal(res.cases.audit01.ok, true);
  assert.equal(res.cases.audit01.oldRejectedReason, "stale_incarnation");
  assert.equal(res.cases.audit01.currentAccepted, true);
  assert.equal(res.cases.audit01.legacyMissingIdentityReason, "missing_identity");
  assert.equal(res.cases.audit01.attemptIdsDistinct, true);
  assert.equal(res.cases.audit01.logicalIdempotencyKeyStable, true);
  assert.equal(res.cases.audit01.berriesHarvested, 0);
  assert.equal(res.cases.audit02.ok, true);
  assert.equal(res.cases.audit02.scriptedDuplicatesOnPreserve, 0);
  assert.equal(res.cases.audit02.naiveResetAcceptedTotal, 6);
  assert.equal(res.cases.audit02.sameJobReplayReason, "duplicate");
  assert.equal(res.cases.audit03.ok, true);
  assert.equal(res.cases.audit03.aliasCheckpointRejected, true);
  assert.equal(res.cases.audit03.quiescentActionMatch, true);
  assert.equal(res.cases.audit04.ok, true);
  assert.equal(res.cases.audit04.digestsDistinct, true);
  assert.equal(res.cases.audit05.ok, true);
  assert.equal(res.cases.audit05.thirdArgUndefined, true);
});

test("Astra 7be10070 recheck (06-08): strict reconciliation identity, single receipt consumption, and stable logical key", () => {
  const res = runRecheck7be10070Checks();
  assert.equal(res.ok, true);
  assert.equal(res.cases.recheck06.ok, true);
  assert.equal(res.cases.recheck06.berriesAfterFirst, 1);
  assert.equal(res.cases.recheck06.berriesAfterSecond, 1);
  assert.equal(res.cases.recheck06.secondApplyRejectedReason, "reconcile_job_mismatch");
  assert.equal(res.cases.recheck06.secondJobRemainsQuarantined, true);
  assert.equal(res.cases.recheck07.ok, true);
  assert.equal(res.cases.recheck07.replayAbsentRejectedReason, "reconcile_job_mismatch");
  assert.equal(res.cases.recheck07.callsCount, 2);
  assert.equal(res.cases.recheck08.ok, true);
  assert.deepEqual(res.cases.recheck08.bareRejectReasons, [
    "missing_reconcile_identity",
    "missing_reconcile_identity",
  ]);
  assert.equal(res.cases.recheck08.attemptIdsDistinct, true);
  assert.equal(res.cases.recheck08.logicalIdempotencyKeyStable, true);
});

test("External execution boundary convergence: full 7-field receipt binding, ambiguous-failure quarantine, real-model gate, and cross-rollback dispatchLedger", async () => {
  const res = await runBoundaryConvergenceChecks();
  assert.equal(res.ok, true);
  assert.equal(res.missingKeyRejected, true);
  assert.equal(res.promiseRejectQuarantined, true);
  assert.equal(res.syncThrowPolicySplit, true);
  assert.equal(res.realExternalDisabled, true);
  assert.equal(res.crossRollbackReconcileBlocked, true);
  assert.equal(res.crossRollbackOutboundBlocked, true);
  assert.equal(res.deferredExpiredSkipped, true);
});

test("Checkpoint integrity: tampered energy fails conservation and tampered grants fails SHA-256 digest", () => {
  const worker = createScriptedMockWorker((req) =>
    req.kind === "compact"
      ? { delayTicks: 2 }
      : { delayTicks: 0, receiptOverrides: { intent: { op: "wait" } } }
  );
  const rt = createRuntime(exp4RepairScenario(), {
    wakeKind: "wake_intent",
    worker,
    compactTimeoutTicks: 5,
  });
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

  const tamperedEnergy = JSON.parse(JSON.stringify(ckpt));
  tamperedEnergy.world.bodies[0][1].E += 1;
  assert.throws(
    () => restoreCheckpoint(tamperedEnergy, { recoveryPolicy: "preserve_inflight" }),
    /energy conservation/i
  );

  const tamperedGrants = JSON.parse(JSON.stringify(ckpt));
  tamperedGrants.world.bodies[0][1].grants.harvest = false;
  assert.throws(
    () => restoreCheckpoint(tamperedGrants, { recoveryPolicy: "preserve_inflight" }),
    /digest mismatch/i
  );
});
