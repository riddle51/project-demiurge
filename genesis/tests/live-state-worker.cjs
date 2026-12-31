// Child worker for Windows SIGKILL atomic-rollback tests against genesis/creature-live-store.cjs.
"use strict";

const fs = require("node:fs");
const liveStore = require("../creature-live-store.cjs");

const HOOK_PROPOSE = `v = self.sense()
s = None
f = None
for it in v.self.items:
    if it.kind == "stick":
        s = it
    if it.kind == "fiber":
        f = it
return v.self.workshop.propose([{"item": s, "qty": 1}, {"item": f, "qty": 1}], "bind", "harvest hook")`;

const MULTI_ACTION_PY = `v = self.sense()
s = None
f = None
for it in v.self.items:
    if it.kind == "stick":
        s = it
    if it.kind == "fiber":
        f = it
made = v.self.workshop.propose([{"item": s, "qty": 1}, {"item": f, "qty": 1}], "bind", "harvest hook")
if not made.ok:
    return made
for o in self.sense().nearby:
    if o.kind == "bush" and o.dx == 1 and o.dz == 0:
        r = made.reap(o)
        if r.ok:
            return self.eat(r)
        return r
return made`;

function compileAccept({ inputs }) {
  return JSON.stringify({
    status: "accept",
    artifact: {
      id: "harvest_hook",
      inputs,
      steps: ["bind"],
      duration: 3,
      output: { type: "harvest_hook", method: "reap", target: "bush", reach: 2, maxUses: null },
    },
  });
}

function actorPrograms(id, _view, tick, scenario) {
  if (scenario === "crash_seq") {
    if (id === "A" && tick === 0) return { source: MULTI_ACTION_PY };
    if (id === "B") {
      return {
        source: `for o in self.sense().nearby:
    if o.kind == "bush" and o.dx == 0 and o.dz == -1:
        p = self.take(o)
        if p.ok:
            return self.eat(p)
        return None`,
      };
    }
    if (id === "C" && tick === 0) return { source: HOOK_PROPOSE };
    return null;
  }
  return null;
}

const [, , dbPath, command, rawArg] = process.argv;
const arg = rawArg ? JSON.parse(rawArg) : {};

if (command === "step") {
  const db = liveStore.openLiveStore(dbPath);
  try {
    const out = liveStore.stepLiveStore(
      db,
      (id, view, t) => actorPrograms(id, view, t, arg.scenario || "crash_seq"),
      {
        compile: compileAccept,
        interventions: arg.interventions || null,
        preserveIdle: true,
        onBeforeCommit: arg.crashBeforeCommit
          ? () => {
              fs.writeSync(1, "ARMED\n");
              Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000);
            }
          : null,
      }
    );
    process.stdout.write(JSON.stringify(out) + "\n");
  } finally {
    db.close();
  }
} else if (command === "verify") {
  const db = liveStore.openLiveStore(dbPath);
  try {
    const v = liveStore.verifyLiveArchive(db);
    const info = liveStore.inspectLiveStore(db);
    process.stdout.write(
      JSON.stringify({
        ok: v.ok,
        tick: info.runtime.state.tick,
        headBytes: info.headBytes,
        counts: info.counts,
        cursor: info.archiveCursor,
      }) + "\n"
    );
  } finally {
    db.close();
  }
} else {
  throw new Error(`Unknown worker command: ${command}`);
}
