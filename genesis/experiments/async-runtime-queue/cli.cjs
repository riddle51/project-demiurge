// Real runnable CLI entry point for the isolated asynchronous multi-Creature runtime queue.
// Uses ONLY offline mock workers and frozen samples (isRealModel: false).
// ZERO paid model requests, ZERO network calls, ZERO credential access.
//
// Usage:
//   node genesis/experiments/async-runtime-queue/cli.cjs --help
//   node genesis/experiments/async-runtime-queue/cli.cjs demo
//   node genesis/experiments/async-runtime-queue/cli.cjs run --scenario exp4 --ticks 10 --delay-a 3
//   node genesis/experiments/async-runtime-queue/cli.cjs experiments [--out results.json]
//   node genesis/experiments/async-runtime-queue/cli.cjs verify
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const {
  completeWorldDigest,
  completeRuntimeDigest,
  serializeCheckpoint,
  restoreCheckpoint,
  saveCheckpointFile,
  loadCheckpointFile,
} = require("./checkpoint.cjs");
const {
  createRuntime,
  enterSleep,
  runDeterministic,
  runWallClockAsync,
  verifyRuntimeInvariants,
  createSummary,
} = require("./queue.cjs");
const {
  FIXTURE_META,
  FORAGER_PY,
  CENTRAL_CONTENDER_PY,
  exp4RepairScenario,
  centralContentionScenario,
  permissionContentionScenario,
  createScriptedMockWorker,
  createWallClockMockWorker,
} = require("./frozen_samples.cjs");
const { runAllExperiments } = require("./experiments.cjs");

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok === "--help" || tok === "-h") {
      args.help = true;
    } else if (tok.startsWith("--")) {
      const key = tok.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        args[key] = next;
        i += 1;
      } else {
        args[key] = true;
      }
    } else {
      args._.push(tok);
    }
  }
  return args;
}

function getScenarioSpec(name) {
  if (name === "central") {
    return {
      config: centralContentionScenario(),
      source: CENTRAL_CONTENDER_PY,
      delayedActor: "N",
    };
  }
  if (name === "permission") {
    return {
      config: permissionContentionScenario(),
      source: FORAGER_PY,
      delayedActor: "A",
    };
  }
  return {
    config: exp4RepairScenario(),
    source: FORAGER_PY,
    delayedActor: "A",
  };
}

function printHelp() {
  console.log(`Genesis Async Runtime Queue CLI (offline mock only, isRealModel: false)

Commands:
  demo
      Run a quick 12-tick 3-Creature demo showing delayed Wake + sleeping Compact isolation.

  run --scenario <exp4|central|permission> [--wake-kind <wake_program|wake_intent>]
      [--ticks N] [--delay-a K] [--wall-clock-ms MS] [--dispatch-mode <immediate|deferred>]
      [--incarnation-id ID] [--stop-at-tick K] [--checkpoint FILE] [--allow-drop-live-vms]
      [--resume-from FILE] [--recovery preserve|crash] [--log-out FILE]
      Run a deterministic or wall-clock async episode with optional pause/resume checkpointing.

  experiments [--out FILE]
      Run Exp 0-5 and audit counterexamples CE-1 through CE-8 and emit JSON.

  verify
      Run all experiments and exit non-zero if any parity, invariant, or counterexample fails.
`);
}

async function cmdDemo() {
  const spec = getScenarioSpec("exp4");
  const worker = createScriptedMockWorker((job) => {
    if (job.kind === "compact") return { delayTicks: 3 };
    return {
      delayTicks: job.actorId === "A" && job.dispatchTick === 0 ? 4 : 0,
      receiptOverrides: { source: spec.source, lang: "py" },
    };
  });
  const rt = createRuntime(spec.config, {
    worker,
    timeoutTicks: 8,
    compactTimeoutTicks: 6,
    maxTicksPerWake: 12,
    fuel: 512,
  });
  runDeterministic(rt, {
    ticks: 12,
    hooks: {
      onTickStart: (state, tick) => {
        if (tick === 6) enterSleep(state, "C", "demo_external_sleep");
      },
    },
  });
  verifyRuntimeInvariants(rt);
  console.log(
    JSON.stringify(
      {
        command: "demo",
        ...FIXTURE_META,
        summary: createSummary(rt),
        worldDigest: completeWorldDigest(rt.world),
        runtimeDigest: completeRuntimeDigest(rt),
      },
      null,
      2
    )
  );
}

async function cmdRun(args) {
  const scenarioName = String(args.scenario || "exp4");
  const spec = getScenarioSpec(scenarioName);
  const ticks = Number(args.ticks ?? 10);
  const delayA = Number(args["delay-a"] ?? 0);
  const wakeKind = args["wake-kind"] === "wake_intent" ? "wake_intent" : "wake_program";
  const dispatchMode = args["dispatch-mode"] === "deferred" ? "deferred" : "immediate";
  const incarnationId = typeof args["incarnation-id"] === "string" ? args["incarnation-id"] : undefined;
  const allowDropLiveVms = Boolean(args["allow-drop-live-vms"]);
  const wallClockMs = args["wall-clock-ms"] !== undefined ? Number(args["wall-clock-ms"]) : null;
  const stopAtTick = args["stop-at-tick"] !== undefined ? Number(args["stop-at-tick"]) : null;
  const ckptOut = typeof args.checkpoint === "string" ? args.checkpoint : null;
  const resumeFrom = typeof args["resume-from"] === "string" ? args["resume-from"] : null;
  const recovery = args.recovery === "crash" ? "quarantine_unknown" : "preserve_inflight";
  const logOut = typeof args["log-out"] === "string" ? args["log-out"] : null;

  const isWallClock = wallClockMs !== null && wallClockMs > 0;
  const worker = isWallClock
    ? createWallClockMockWorker({ [spec.delayedActor]: delayA }, (req) =>
        req.kind === "wake_intent"
          ? { intent: { op: "wait" } }
          : { source: spec.source, lang: "py" }
      )
    : createScriptedMockWorker((req) => ({
        delayTicks: req.actorId === spec.delayedActor ? delayA : 0,
        receiptOverrides:
          req.kind === "wake_intent"
            ? { intent: { op: "wait" } }
            : { source: spec.source, lang: "py" },
      }));

  let rt;
  if (resumeFrom) {
    const raw = loadCheckpointFile(resumeFrom);
    rt = restoreCheckpoint(raw, { recoveryPolicy: recovery, worker });
    rt.options.dispatchMode = dispatchMode;
    if (logOut) rt.options.logPath = logOut;
  } else {
    rt = createRuntime(spec.config, {
      worker,
      incarnationId,
      wakeKind,
      dispatchMode,
      timeoutTicks: 8,
      maxTicksPerWake: 20,
      fuel: 512,
      logPath: logOut,
    });
  }

  try {
    if (isWallClock) {
      await runWallClockAsync(rt, { ticks, tickIntervalMs: wallClockMs });
    } else {
      runDeterministic(rt, { ticks, stopAtTick });
    }
  } finally {
    if (isWallClock) worker.dispose();
  }

  if (ckptOut) {
    saveCheckpointFile(ckptOut, serializeCheckpoint(rt, { allowDropLiveVms }));
  }

  verifyRuntimeInvariants(rt);
  console.log(
    JSON.stringify(
      {
        command: "run",
        scenario: scenarioName,
        ...FIXTURE_META,
        summary: createSummary(rt),
        worldDigest: completeWorldDigest(rt.world),
        runtimeDigest: completeRuntimeDigest(rt),
        invariantsOk: true,
      },
      null,
      2
    )
  );
}

async function cmdExperiments(args) {
  const results = await runAllExperiments({ includeSubprocessTest: true });
  const text = JSON.stringify(results, null, 2) + "\n";
  if (typeof args.out === "string") {
    const outPath = path.resolve(args.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, text, "utf8");
  }
  process.stdout.write(text);
}

async function cmdVerify() {
  const results = await runAllExperiments({ includeSubprocessTest: true });
  const byId = Object.fromEntries(results.exp5.cases.map((c) => [c.id, c]));
  const checks = {
    exp0_fingerprintMatch: results.exp0.fingerprintMatch,
    exp0_completeDigestMatch: results.exp0.completeDigestMatch,
    exp0_blindSpotClosed:
      results.exp0.simFingerprintHeldTypeBlindSpotConfirmed &&
      results.exp0.completeDigestClosesBlindSpot,
    exp1_allInvariantsOk: results.exp1.rows.every((r) => r.invariantsOk),
    exp1_delayedProgress: results.exp1.rows
      .filter((r) => r.delayTicks >= 2)
      .every((r) => r.ticksAdvancedWhileDelayed >= 1 && r.peerActionsWhileDelayed >= 1),
    exp2_wallClockNonBlocking:
      results.exp2.ticksAdvancedWhileAPending >= 2 &&
      results.exp2.bActionsWhileAPending >= 1 &&
      results.exp2.cActionsWhileAPending >= 1 &&
      results.exp2.pendingTimersAfterDispose === 0 &&
      results.exp2.deferredZeroSyncSubmits === true,
    exp3_compactBcIsolation:
      results.exp3.bcDigestIdenticalAcrossAllVariants &&
      results.exp3.interruptSubcheck.aMemoryVersion === 1 &&
      results.exp3.interruptSubcheck.aCompactsDispatched === 1,
    exp4_reverification:
      results.exp4.grantRevokedMidFlight.ok &&
      results.exp4.bushDepletedMidFlight.ok &&
      results.exp4.groundItemSnatchedMidFlight.ok &&
      results.exp4.liveContentionOnArrival.ok,
    ce5_repeatedCrashIsolation: byId["CE-5_stop_resume"]?.p0RepeatedCrashOk === true,
    ce5_freshWorkerRcptCounterSafe: byId["CE-5_stop_resume"]?.p0NaiveWorkerCounterOk === true,
    ce6_aliasingMidVmFailClosed: byId["CE-6_mid_vm_aliasing_boundary"]?.ok === true,
    ce7_worldDigestConfigSensitive: byId["CE-7_world_digest_config_sensitivity"]?.ok === true,
    ce8_workerIsolationAndSyncBoundary: byId["CE-8_worker_isolation_and_sync_boundary"]?.ok === true,
    audit_2b4bfa24_inverted: results.audit2b4bfa24Inverted?.ok === true,
    recheck_7be10070_closed: results.recheck7be10070?.ok === true,
    boundary_convergence_verified: results.boundaryConvergence?.ok === true,
    exp5_allCounterexamples: results.allCounterexamplesPassed,
  };
  const allOk = Object.values(checks).every(Boolean);
  console.log(JSON.stringify({ ok: allOk, ...FIXTURE_META, checks }, null, 2));
  if (!allOk) process.exitCode = 1;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0];
  if (args.help || !cmd) {
    printHelp();
    return;
  }
  if (cmd === "demo") return cmdDemo();
  if (cmd === "run") return cmdRun(args);
  if (cmd === "experiments") return cmdExperiments(args);
  if (cmd === "verify") return cmdVerify();
  throw new Error(`Unknown command: ${cmd}. Use --help.`);
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
