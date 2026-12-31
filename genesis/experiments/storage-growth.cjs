// Original offline measurement harness. See storage-growth.md for provenance and limits.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const d = require("../creature-dispatcher.cjs");
const logos = require("../creature-logos.cjs");
const world = require("../creature-world.cjs");

const bytes = value => Buffer.byteLength(JSON.stringify(value));
const raw = db => db.prepare("SELECT envelope FROM head").get().envelope;
const mock = (_, key, fed) => ({
  finish_reason: "tool_calls",
  message: { role: "assistant", tool_calls: [{
    id: key.actorId + key.epoch, type: "function",
    function: { name: "run", arguments: JSON.stringify({ code: fed ? "picked = self.take(self.sense().nearby[0])\nreturn self.eat(picked)" : "return self.wait()" }) },
  }] },
});

function measure(mode, radius, fed = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "growth-"));
  const file = path.join(dir, "run.db");
  const n = radius + 1;
  const config = {
    map: Array(2*n+1).fill(".".repeat(2*n+1)), visibility: radius, manufacturing: true,
    bushes: fed ? [2, 4].map(x => ({ id: "plant"+x, x, z: 2, berries: 1, regenEvery: 3 })) : [],
    bodies: ["A", "B"].map((id, i) => ({ id, x: n-1+2*i, z: n, S: 80, E: 40 })),
  };
  d.initStore(file, config);
  let db = d.openStore(file);
  let journalSample = 0, phase, updates = 0, rewritten = 0, repeated = 0;
  function sample() {
    const envelope = raw(db);
    const h = JSON.parse(envelope).payload;
    const p = JSON.parse(h.runtimeCheckpoint).payload;
    const history = h.nativeHistory ?? [];
    const service = db.prepare("SELECT count(*) calls, coalesce(sum(length(CAST(request AS BLOB))),0) requests, " +
      "coalesce(max(length(CAST(request AS BLOB))),0) largest FROM mock_service").get();
    console.log(JSON.stringify({ mode, radius, fed, tick: p.worldCheckpoint.payload.tick,
      turns: history.length, head: Buffer.byteLength(envelope), runtime: Buffer.byteLength(h.runtimeCheckpoint),
      world: bytes(p.worldCheckpoint), journal: bytes(p.worldCheckpoint.payload.journal),
      events: bytes(p.worldCheckpoint.payload.events), refs: bytes(p.worldCheckpoint.payload.refs),
      vm: bytes(p.procs), history: bytes(history), holds: bytes(h.holds), settled: bytes(h.settledLog),
      ...service, updates, rewritten, repeated, journalSample, db: fs.statSync(file).size,
      wal: fs.existsSync(file+"-wal") ? fs.statSync(file+"-wal").size : 0 }));
  }
  try {
    if (mode === "wal") db.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0");
    // Count logical UPDATE bytes. Failed runs stop at first rejection before UPDATE.
    db.function("account", (size, history) => {
      if (fs.existsSync(file+"-journal")) journalSample += fs.statSync(file+"-journal").size;
      updates++;
      rewritten += size;
      repeated += history ?? 0;
      return 0;
    });
    db.exec("CREATE TEMP TRIGGER measure AFTER UPDATE ON head BEGIN " +
      "SELECT account(length(CAST(new.envelope AS BLOB)), " +
      "length(CAST(json_extract(new.envelope,'$.payload.nativeHistory') AS BLOB))); END");
    sample();
    let blocked = false;
    for (let round = 1; round <= (fed ? 24 : 6); round++) {
      try {
        for (const id of ["A", "B"]) {
          phase = "reserve " + id;
          const receipt = d.dispatchNativeWake(db, id, (req, key) => mock(req, key, fed));
          phase = "deliver " + id;
          assert.ok(d.deliverNativeWakeReply(db, receipt).accepted);
        }
        phase = "install";
        d.tick(db);
        if (fed) d.tick(db);
        phase = "complete";
        d.tick(db);
      } catch (err) {
        if (radius === 2 || !/storage capacity exhausted|JSON exceeds 8388608 bytes/.test(err.message)) throw err;
        console.log({ round, phase, error: err.message });
        blocked = true;
        sample();
        break;
      }
      if (!fed || round % 6 === 0) sample();
      assert.equal(d.inspectStore(db).head.nativeHistory.length, 2*round);
    }
    assert.equal(blocked, radius > 2);
    const saved = raw(db);
    db.close();
    const start = performance.now();
    db = d.openStore(file);
    assert.deepEqual(d.recover(db).quarantined, []);
    const { head, runtime } = d.inspectStore(db);
    console.log({ recoverMs: Math.round(performance.now()-start), reopenedDb: fs.statSync(file).size });
    assert.equal(raw(db), saved);
    assert.deepEqual(world.replay(config, runtime.state.journal), runtime.state);
    const rows = d.listMockAcceptances(db);
    for (const actor of ["A", "B"]) {
      const turns = head.nativeHistory.filter(t => t.key.actorId === actor);
      const requests = rows.filter(r => r.binding.actorId === actor);
      assert.equal(requests.length, turns.length);
      const messages = [];
      for (const [i, turn] of turns.entries()) {
        assert.deepEqual(structuredClone(requests[i].binding), turn.key);
        const [user, assistant, tool] = turn.messages;
        assert.deepEqual(structuredClone(requests[i].request.messages), [...messages, user]);
        assert.equal(tool.tool_call_id, assistant.tool_calls[0].id);
        assert.equal(JSON.parse(tool.content).status, "return");
        if (fed) assert.equal(JSON.parse(tool.content).value.ok, true);
        messages.push(...turn.messages);
      }
    }
    if (blocked) {
      assert.equal(phase, "reserve A");
      assert.throws(() => d.dispatchNativeWake(db, "B", mock), /JSON exceeds 8388608 bytes/);
      assert.equal(raw(db), saved);
      assert.equal(d.tick(db).tick, runtime.state.tick+1);
      console.log("both reservations blocked, tick still available");
    } else if (fed) {
      const pending = d.dispatchNativeWake(db, "A", mock);
      db.close();
      db = d.openStore(file);
      assert.equal(d.recover(db).quarantined[0].idempotencyKey, pending.key.idempotencyKey);
      assert.deepEqual(d.recover(db).quarantined, []);
      assert.throws(() => d.dispatchNativeWake(db, "A", mock), /occupied/);
      assert.equal(d.listMockAcceptances(db).length, rows.length+1);
      assert.deepEqual(d.inspectStore(db).head.nativeHistory, head.nativeHistory);
    } else if (mode === "delete") {
      idle(db, config);
    }
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function idle(db, config) {
  d.tick(db);
  d.tick(db);
  const { head, runtime } = d.inspectStore(db);
  assert.ok([...runtime.state.bodies.values()].every(body => !body.alive));
  // Advance every world tick via the dispatcher idle policy. Skip intermediate
  // SQLite writes. Estimate the crossing incrementally, then check both sides.
  const step = (r = runtime) => logos.stepRuntime(r, () => null, { preserveIdle: true });
  const state = runtime.state;
  const checkpoint = () => logos.saveRuntimeCheckpoint(runtime);
  const size = () => Buffer.byteLength(checkpoint());
  while (state.tick < 1000) step();
  console.log({ tick: state.tick, runtime: size(), journal: bytes(state.journal) });
  let estimate = size();
  while (estimate < logos.MAX_RUNTIME_BYTES - 256) {
    step();
    estimate += 1 + bytes(state.journal.at(-1));
  }
  let previous;
  while (size() <= logos.MAX_RUNTIME_BYTES) {
    previous = checkpoint();
    step();
  }
  assert.ok(previous);
  assert.deepEqual(world.replay(config, state.journal), state);
  const next = checkpoint();
  assert.throws(() => logos.loadRuntimeCheckpoint(next), /JSON exceeds 4194304 bytes/);
  head.runtimeCheckpoint = previous;
  const envelope = JSON.stringify({ payload: head, digest: world.sha256Hex(world.canonicalJson(head)) });
  db.prepare("UPDATE head SET envelope=? WHERE id=1").run(envelope);
  const start = performance.now();
  d.recover(db);
  const restored = d.inspectStore(db);
  console.log({ recoverInspectMs: Math.round(performance.now()-start), tick: restored.runtime.state.tick,
    runtime: Buffer.byteLength(previous), journal: bytes(restored.runtime.state.journal),
    world: bytes(JSON.parse(previous).payload.worldCheckpoint), head: Buffer.byteLength(envelope),
    rejected: Buffer.byteLength(next) });
  assert.equal(raw(db), envelope);
  step(restored.runtime);
  assert.equal(logos.saveRuntimeCheckpoint(restored.runtime), next);
  assert.throws(() => d.tick(db), /storage capacity exhausted/);
  assert.equal(raw(db), envelope);
}

measure("delete", 2);
measure("delete", 2, true);
measure("wal", 2, true);
measure("delete", 90);
