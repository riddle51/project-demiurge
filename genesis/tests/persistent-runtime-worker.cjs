// Child-process CLI worker for cross-process persistence and real Windows kill/restart tests.
// Invokes genesis/creature-dispatcher.cjs directly; zero separate simulator.
"use strict";

const fs = require("node:fs");
const dispatcher = require("../creature-dispatcher.cjs");
const world = require("../creature-world.cjs");

function armAndWaitForKill() {
  fs.writeSync(1, "ARMED\n");
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15000);
}

function acceptReply(request, { duration = 3, steps = ["bind"], output = null } = {}) {
  return JSON.stringify({
    status: "accept",
    artifact: {
      id: "harvest_hook",
      inputs: request.inputs,
      steps,
      duration,
      output: output || { type: "harvest_hook", method: "reap", target: "bush", reach: 2, maxUses: null },
    },
  });
}

function summarize(db) {
  const { head, runtime } = dispatcher.inspectStore(db);
  const { state } = runtime;
  const bodies = {};
  for (const [id, b] of state.bodies.entries()) {
    bodies[id] = {
      alive: b.alive,
      x: b.x,
      z: b.z,
      E: b.E,
      S: b.S,
      busy: !world.isReady(state, id),
      busyUntil: b.busyUntil ?? null,
      jobKind: b.job ? b.job.kind : null,
      jobStartedAt: b.job ? b.job.startedAt : null,
      lastResult: b.lastResult,
      energySpent: b.energyLedger.spent,
      inv: world.inventoryOf(state, id).map((it) => ({
        id: it.id,
        type: it.type,
        qty: it.qty,
        uses: it.tool ? it.tool.uses : null,
      })),
    };
  }
  const returns = {};
  for (const [id, val] of runtime.returns.entries()) {
    returns[id] = val;
  }
  return {
    tick: state.tick,
    incarnationId: head.incarnationId,
    runGeneration: head.runGeneration,
    wakes: head.wakes,
    compilers: Object.fromEntries(
      Object.entries(head.compilers).map(([k, v]) => [k, v ? { ...v, request: undefined } : null])
    ),
    holdsCount: Object.keys(head.holds).length,
    quarantineCount: Object.keys(head.quarantine).length,
    quarantineKeys: Object.keys(head.quarantine).sort(),
    sensedEdges: head.sensedEdges,
    recipesCount: state.recipes.size,
    stats: state.stats,
    bodies,
    returns,
    mockCount: dispatcher.listMockAcceptances(db).length,
  };
}

const [, , dbPath, command, rawArg] = process.argv;
const arg = rawArg ? JSON.parse(rawArg) : {};

const db = dispatcher.openStore(dbPath);
try {
  let out;
  if (command === "tick") {
    out = dispatcher.tick(db, {
      interventions: arg.interventions || null,
      stimulus: arg.stimulus || null,
      onBeforeCommit: arg.crashBeforeCommit ? armAndWaitForKill : null,
    });
  } else if (command === "recover") {
    out = dispatcher.recover(db);
  } else if (command === "dispatch-compiler") {
    const mode = arg.mode || "accept";
    out = dispatcher.dispatchCompiler(
      db,
      arg.actorId || "A",
      (request) => {
        if (mode === "error") return { error: true };
        if (mode === "reject") return '{"status":"reject"}';
        if (mode === "clarify") return '{"status":"clarify"}';
        if (mode === "invalid") return "{broken";
        if (mode === "illegal_method") return acceptReply(request, { steps: ["forge"] });
        if (mode === "illegal_function") {
          return acceptReply(request, {
            output: { type: "harvest_hook", method: "spawn", target: "bush", reach: 2, maxUses: null },
          });
        }
        return acceptReply(request, { duration: arg.duration ?? 3 });
      },
      { afterMarkSent: arg.crashAfterMarkSent ? armAndWaitForKill : null }
    );
  } else if (command === "deliver-compiler") {
    dispatcher.deliverCompilerReply(db, arg.receipt, {
      verifyMockService: Boolean(arg.verifyMockService),
    });
    out = { ok: true };
  } else if (command === "dispatch-wake") {
    out = dispatcher.dispatchWake(
      db,
      arg.actorId,
      () => arg.program,
      {
        replace: Boolean(arg.replace),
        afterReserve: arg.crashAfterReserve ? armAndWaitForKill : null,
      }
    );
  } else if (command === "deliver-wake") {
    out = dispatcher.deliverWakeReply(db, arg.receipt, {
      verifyMockService: Boolean(arg.verifyMockService),
    });
  } else if (command === "status") {
    out = summarize(db);
  } else {
    throw new Error(`Unknown worker command: ${command}`);
  }
  fs.writeSync(1, JSON.stringify(out) + "\n");
} finally {
  db.close();
}
