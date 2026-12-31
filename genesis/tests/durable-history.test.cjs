// Focused durability, equivalence, tamper, and boundary tests for opt-in
// historyStorage: "ledger" (genesis.creature.dispatcher.v2).
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const d = require("../creature-dispatcher.cjs");
const world = require("../creature-world.cjs");

const DISPATCHER_PATH = path.join(__dirname, "..", "creature-dispatcher.cjs");
const WORKER_ENV = { SystemRoot: process.env.SystemRoot };

const baseConfig = {
  map: Array(7).fill("......."),
  visibility: 2,
  manufacturing: true,
  initialConflictOffset: 0,
  bodies: [
    { id: "A", x: 2, z: 2, S: 80, E: 40 },
    { id: "B", x: 4, z: 2, S: 80, E: 40 },
  ],
  bushes: [{ id: "hidden-plant", x: 3, z: 2, berries: 1 }],
};

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "genesis-durable-history-"));
}

function makeStore(t, scene = baseConfig, options = { historyStorage: "ledger" }) {
  const dir = makeTempDir();
  const file = path.join(dir, "test.db");
  d.initStore(file, scene, options);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, file };
}

function withDb(file, fn) {
  const db = d.openStore(file);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

function choice(id, code) {
  return {
    finish_reason: "tool_calls",
    message: {
      role: "assistant",
      content: null,
      reasoning_content: "discard-me",
      tool_calls: [
        {
          id,
          type: "function",
          function: { name: "run", arguments: JSON.stringify({ code }, null, 2) },
        },
      ],
    },
  };
}

function rawEnvelope(db) {
  return db.prepare("SELECT envelope FROM head WHERE id = 1").get().envelope;
}

function rewriteHead(db, mutatePayload) {
  const env = JSON.parse(rawEnvelope(db));
  mutatePayload(env.payload);
  env.digest = world.sha256Hex(world.canonicalJson(env.payload));
  db.prepare("UPDATE head SET envelope = ? WHERE id = 1").run(JSON.stringify(env));
}

function runChildExit(file, script) {
  const child = spawnSync(
    process.execPath,
    [
      "-e",
      `
      const d = require(${JSON.stringify(DISPATCHER_PATH)});
      const db = d.openStore(process.argv[1]);
      const choice = ${choice};
      const exit = () => process.exit(71);
      d.recover(db);
      ${script}
      `,
      file,
    ],
    { cwd: path.join(__dirname, ".."), encoding: "utf8", timeout: 15000, env: WORKER_ENV }
  );
  assert.equal(child.status, 71, child.stderr || child.stdout);
}

function spawnAndKill(file, script) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        "-e",
        `
        const fs = require("node:fs");
        const d = require(${JSON.stringify(DISPATCHER_PATH)});
        const db = d.openStore(process.argv[1]);
        const choice = ${choice};
        const arm = () => {
          fs.writeSync(1, "ARMED\\n");
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15000);
        };
        d.recover(db);
        ${script}
        `,
        file,
      ],
      { cwd: path.join(__dirname, ".."), stdio: ["ignore", "pipe", "pipe"], env: WORKER_ENV }
    );
    let stdout = "";
    let stderr = "";
    let killed = false;
    const timer = setTimeout(() => {
      if (!killed) child.kill("SIGKILL");
      reject(new Error(`Timed out waiting for ARMED. stdout=${stdout} stderr=${stderr}`));
    }, 15000);
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
      if (!killed && stdout.includes("ARMED\n")) {
        killed = true;
        child.kill("SIGKILL");
      }
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (!killed) {
        reject(new Error(`Child exited before ARMED (code=${code}, signal=${signal}): ${stderr}`));
      } else {
        resolve({ code, signal });
      }
    });
  });
}

function normalizedTurns(turns) {
  return turns.map((turn) => ({
    runGeneration: turn.key.runGeneration,
    actorId: turn.key.actorId,
    epoch: turn.key.epoch,
    kind: turn.key.kind,
    messages: turn.messages,
  }));
}

function runEquivalenceScenario(file) {
  return withDb(file, (db) => {
    const malformed = choice("bad", "return 1");
    malformed.message.tool_calls[0].function.arguments = '{"code":"return 1","code":"return 2"}';
    const truncated = { ...choice("short", "return 1"), finish_reason: "length" };

    assert.equal(d.deliverNativeWakeReply(db, d.dispatchNativeWake(db, "A", () => malformed)).reason, "format");
    assert.equal(d.deliverNativeWakeReply(db, d.dispatchNativeWake(db, "A", () => truncated)).reason, "truncated");
    assert.equal(d.deliverNativeWakeReply(db, d.dispatchNativeWake(db, "A", () => choice("syn-a", "break"))).reason, "compile_error");

    const proposeCode = [
      "v = self.sense()",
      "for it in v.self.items:",
      '    if it.kind == "stick":',
      "        s = it",
      '    if it.kind == "fiber":',
      "        f = it",
      'return v.self.workshop.propose([{"item": s, "qty": 1}, {"item": f, "qty": 1}], "bind", "harvest hook")',
    ].join("\n");
    assert.equal(d.deliverNativeWakeReply(db, d.dispatchNativeWake(db, "A", () => choice("make-a", proposeCode))).accepted, true);
    assert.equal(
      d.deliverNativeWakeReply(
        db,
        d.dispatchNativeWake(db, "B", () => choice("pick-b", "return self.take(self.sense().nearby[0]);"), { lang: "js" })
      ).accepted,
      true
    );
    const tick1 = d.tick(db, { stimulus: { strength: 3, senseThreshold: 1, interruptThreshold: 3 } });
    assert.ok(tick1.sensedNow.some((e) => e.actor === "A"));
    const refusal = d.dispatchCompiler(db, "A", () => '{"status":"reject"}');
    d.deliverCompilerReply(db, refusal, { verifyMockService: true });
    d.tick(db);
    d.tick(db);

    assert.equal(
      d.deliverNativeWakeReply(db, d.dispatchNativeWake(db, "A", () => choice("fault-a", "return missing_var"))).accepted,
      true
    );
    assert.equal(
      d.deliverNativeWakeReply(db, d.dispatchNativeWake(db, "B", () => choice("move-b", 'return self.move("east");'), { lang: "js" })).accepted,
      true
    );
    d.tick(db);
    d.tick(db);

    const raw = JSON.parse(rawEnvelope(db));
    const inspected = d.inspectStore(db);
    const history = d.listNativeHistory(db);
    const historyA = d.listNativeHistory(db, { actorId: "A" });
    const historyB = d.listNativeHistory(db, { actorId: "B" });
    const rows = d.listMockAcceptances(db);
    const mockRaw =
      raw.payload.format === d.DISPATCHER_LEDGER_FORMAT
        ? db.prepare("SELECT kind, request, request_ref FROM mock_service ORDER BY seq ASC").all()
        : db.prepare("SELECT kind, request, NULL AS request_ref FROM mock_service ORDER BY seq ASC").all();
    return { raw, inspected, history, historyA, historyB, rows, mockRaw };
  });
}

test("1. ledger mode preserves exact history, logical requests, digests, and replay vs inline", (t) => {
  const scene = { ...baseConfig, items: ["stick", "fiber"].map((type) => ({ id: type, type, holder: "A" })) };
  const inlineStore = makeStore(t, scene, { historyStorage: "inline" });
  const ledgerStore = makeStore(t, scene, { historyStorage: "ledger" });

  const inlineRes = runEquivalenceScenario(inlineStore.file);
  const ledgerRes = runEquivalenceScenario(ledgerStore.file);

  assert.equal(inlineRes.raw.payload.format, d.DISPATCHER_FORMAT);
  assert.equal(ledgerRes.raw.payload.format, d.DISPATCHER_LEDGER_FORMAT);
  assert.equal(ledgerRes.raw.payload.nativeHistory, undefined);
  assert.equal(ledgerRes.inspected.head.nativeHistory, undefined);
  assert.equal(ledgerRes.raw.payload.historyLedger.count, ledgerRes.history.length);

  assert.deepEqual(ledgerRes.history, ledgerRes.inspected.nativeHistory);
  assert.deepEqual(normalizedTurns(ledgerRes.history), normalizedTurns(inlineRes.history));
  assert.deepEqual(normalizedTurns(ledgerRes.historyA), normalizedTurns(inlineRes.historyA));
  assert.deepEqual(normalizedTurns(ledgerRes.historyB), normalizedTurns(inlineRes.historyB));

  assert.equal(ledgerRes.rows.length, inlineRes.rows.length);
  for (let i = 0; i < ledgerRes.rows.length; i++) {
    const inRow = inlineRes.rows[i];
    const ledRow = ledgerRes.rows[i];
    assert.equal(ledRow.kind, inRow.kind);
    assert.equal(ledRow.binding.actorId, inRow.binding.actorId);
    assert.equal(ledRow.binding.epoch, inRow.binding.epoch);
    if (ledRow.kind === "wake_intent") {
      const inCanon = world.canonicalJson(inRow.request);
      const ledCanon = world.canonicalJson(ledRow.request);
      assert.equal(ledCanon, inCanon);
      assert.equal(world.sha256Hex(ledCanon), world.sha256Hex(inCanon));
      assert.equal(ledgerRes.mockRaw[i].request, null);
      assert.notEqual(ledgerRes.mockRaw[i].request_ref, null);
    } else {
      assert.equal(world.canonicalJson(ledRow.request), world.canonicalJson(inRow.request));
      assert.notEqual(ledgerRes.mockRaw[i].request, null);
      assert.equal(ledgerRes.mockRaw[i].request_ref, null);
    }
  }

  assert.doesNotMatch(JSON.stringify(ledgerRes.rows), /discard-me|hidden-plant/);
  assert.deepEqual(
    world.replay(scene, ledgerRes.inspected.runtime.state.journal),
    ledgerRes.inspected.runtime.state
  );
  assert.equal(
    world.canonicalJson(world.saveCheckpoint(ledgerRes.inspected.runtime.state)),
    world.canonicalJson(world.saveCheckpoint(inlineRes.inspected.runtime.state))
  );
});

test("2. true SIGKILL rollback before settlement/compile-error, post-settlement durability, quarantine, and peer progress", async (t) => {
  // 2a: kill before terminal tick commit rolls back both native_history and head atomically
  const settleStore = makeStore(t);
  const takeReply = choice("take-1", "picked = self.take(self.sense().nearby[0])\nreturn picked");
  runChildExit(
    settleStore.file,
    `
    const rec = d.dispatchNativeWake(db, "A", () => (${JSON.stringify(takeReply)}));
    if (!d.deliverNativeWakeReply(db, rec).accepted) process.exit(1);
    d.tick(db);
    exit();
    `
  );
  await spawnAndKill(settleStore.file, "d.tick(db, { onBeforeCommit: arm });");
  withDb(settleStore.file, (db) => {
    assert.deepEqual(d.recover(db).quarantined, []);
    assert.equal(db.prepare("SELECT count(*) n FROM native_history").get().n, 0);
    const before = d.inspectStore(db);
    assert.equal(before.runtime.state.tick, 1);
    assert.equal(before.head.historyLedger.count, 0);
    assert.equal(before.nativeHistory.length, 0);
    d.tick(db);
  });
  runChildExit(settleStore.file, "exit();");
  withDb(settleStore.file, (db) => {
    assert.deepEqual(d.recover(db).quarantined, []);
    const { head, runtime, nativeHistory } = d.inspectStore(db);
    assert.equal(db.prepare("SELECT count(*) n FROM native_history").get().n, 1);
    assert.equal(head.historyLedger.count, 1);
    assert.equal(nativeHistory.length, 1);
    assert.equal(runtime.actions.get("A"), 1);
    assert.deepEqual(world.replay(baseConfig, runtime.state.journal), runtime.state);
    const [row] = d.listMockAcceptances(db);
    assert.throws(() => d.deliverNativeWakeReply(db, row.receipt), /inactive/);
    const dup = d.dispatchNativeWake(db, "A", () => takeReply);
    assert.equal(d.deliverNativeWakeReply(db, dup).reason, "duplicate_call_id");
    assert.equal(db.prepare("SELECT count(*) n FROM native_history").get().n, 1);
  });

  // 2b: kill inside compile_error admission commit rolls back both native_history and head
  const compileStore = makeStore(t);
  const badReply = choice("syntax-err", "break");
  await spawnAndKill(
    compileStore.file,
    `
    const rec = d.dispatchNativeWake(db, "A", () => (${JSON.stringify(badReply)}));
    d.deliverNativeWakeReply(db, rec, { onBeforeCommit: arm });
    `
  );
  withDb(compileStore.file, (db) => {
    assert.equal(db.prepare("SELECT count(*) n FROM native_history").get().n, 0);
    const pre = d.inspectStore(db);
    assert.equal(pre.head.wakes.A.status, "sent");
    assert.equal(pre.head.historyLedger.count, 0);
    const q1 = d.recover(db);
    assert.equal(q1.quarantined.length, 1);
    assert.equal(q1.quarantined[0].actorId, "A");
    assert.deepEqual(d.recover(db).quarantined, []);
    const [row] = d.listMockAcceptances(db);
    assert.throws(() => d.deliverNativeWakeReply(db, row.receipt), /inactive/);
    assert.throws(() => d.dispatchNativeWake(db, "A", () => badReply), /occupied/);
    assert.equal(db.prepare("SELECT count(*) n FROM native_history").get().n, 0);
    assert.equal(Object.keys(d.inspectStore(db).head.holds).length, 1);
  });

  // 2c: kill after dispatch before delivery quarantines A; peer B completes 2 turns cleanly
  const peerStore = makeStore(t);
  await spawnAndKill(
    peerStore.file,
    `d.dispatchNativeWake(db, "A", () => choice("lost-a", "return 1"), { afterReserve: arm });`
  );
  withDb(peerStore.file, (db) => {
    const q = d.recover(db);
    assert.equal(q.quarantined.length, 1);
    assert.equal(q.quarantined[0].actorId, "A");
    assert.deepEqual(d.recover(db).quarantined, []);
    assert.throws(() => d.dispatchNativeWake(db, "A", () => choice("retry", "return 1")), /occupied/);
    const b1 = d.dispatchNativeWake(db, "B", () => choice("b-1", 'return self.move("east");'), { lang: "js" });
    assert.equal(d.deliverNativeWakeReply(db, b1).accepted, true);
    d.tick(db);
    d.tick(db);
    const b2 = d.dispatchNativeWake(db, "B", () => choice("b-2", 'return self.move("north");'), { lang: "js" });
    assert.equal(d.deliverNativeWakeReply(db, b2).accepted, true);
    d.tick(db);
    d.tick(db);
    const { head, runtime, nativeHistory } = d.inspectStore(db);
    assert.equal(runtime.wakes.get("A"), 0);
    assert.equal(runtime.wakes.get("B"), 2);
    assert.equal(runtime.state.bodies.get("B").x, 5);
    assert.equal(runtime.state.bodies.get("B").z, 1);
    assert.deepEqual(nativeHistory.map((turn) => turn.key.actorId), ["B", "B"]);
    assert.equal(Object.keys(head.holds).length, 3);
    assert.equal(Object.keys(head.quarantine).length, 1);
    const rows = d.listMockAcceptances(db);
    assert.equal(rows.length, 2);
    const refs = db.prepare("SELECT request_ref FROM mock_service ORDER BY seq ASC").all();
    for (let i = 0; i < rows.length; i++) {
      const ref = JSON.parse(refs[i].request_ref);
      assert.equal(world.sha256Hex(world.canonicalJson(rows[i].request)), ref.requestDigest);
    }
    assert.deepEqual(world.replay(baseConfig, runtime.state.journal), runtime.state);
  });
});

test("3. missing, extra, reordered, and tampered ledger or request_ref rows fail closed", (t) => {
  const base = makeStore(t);
  let activeReceipt;
  withDb(base.file, (db) => {
    const a1 = d.dispatchNativeWake(db, "A", () => choice("a-1", "return self.wait()"));
    assert.equal(d.deliverNativeWakeReply(db, a1).accepted, true);
    d.tick(db);
    d.tick(db);
    const a2 = d.dispatchNativeWake(db, "A", () => choice("a-2", "return self.wait()"));
    assert.equal(d.deliverNativeWakeReply(db, a2).accepted, true);
    d.tick(db);
    d.tick(db);
    const b1 = d.dispatchNativeWake(db, "B", () => choice("b-1", "return self.wait()"));
    assert.equal(d.deliverNativeWakeReply(db, b1).accepted, true);
    d.tick(db);
    d.tick(db);
    activeReceipt = d.dispatchNativeWake(db, "B", () => choice("b-active", "return self.wait()"));
  });

  function cloneAndCheck(label, mutate, { checkDeliver = false } = {}) {
    const copy = path.join(base.dir, `${label}.db`);
    fs.copyFileSync(base.file, copy);
    withDb(copy, (db) => {
      mutate(db);
      assert.throws(() => d.inspectStore(db), /./, `${label}: inspectStore`);
      assert.throws(() => d.listNativeHistory(db), /./, `${label}: listNativeHistory`);
      assert.throws(() => d.listMockAcceptances(db), /./, `${label}: listMockAcceptances`);
      assert.throws(() => d.recover(db), /./, `${label}: recover`);
      assert.throws(() => d.tick(db), /./, `${label}: tick`);
      if (checkDeliver) {
        assert.throws(() => d.deliverNativeWakeReply(db, activeReceipt), /./, `${label}: deliver`);
      }
    });
  }

  function cloneAndCheckMock(label, mutate, { checkDeliver = false } = {}) {
    const copy = path.join(base.dir, `${label}.db`);
    fs.copyFileSync(base.file, copy);
    withDb(copy, (db) => {
      mutate(db);
      assert.throws(() => d.listMockAcceptances(db), /./, `${label}: listMockAcceptances`);
      if (checkDeliver) {
        assert.throws(() => d.deliverNativeWakeReply(db, activeReceipt), /./, `${label}: deliver`);
      }
    });
  }

  cloneAndCheck("missing-row", (db) => {
    db.prepare("DELETE FROM native_history WHERE seq = 2").run();
  });

  cloneAndCheck("extra-row", (db) => {
    const row = db.prepare("SELECT * FROM native_history WHERE seq = 1").get();
    db.prepare(
      "INSERT INTO native_history(seq, actor_id, actor_seq, epoch, idempotency_key, tool_call_id, turn_json, turn_digest, actor_chain_digest, global_chain_digest) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(99, row.actor_id, 99, 99, "extra/A/99", "extra-id", row.turn_json, row.turn_digest, row.actor_chain_digest, row.global_chain_digest);
  });

  cloneAndCheck("reordered-rows", (db) => {
    const r1 = db.prepare("SELECT * FROM native_history WHERE seq = 1").get();
    const r2 = db.prepare("SELECT * FROM native_history WHERE seq = 2").get();
    db.prepare("DELETE FROM native_history WHERE seq IN (1, 2)").run();
    const ins = db.prepare(
      "INSERT INTO native_history(seq, actor_id, actor_seq, epoch, idempotency_key, tool_call_id, turn_json, turn_digest, actor_chain_digest, global_chain_digest) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    );
    ins.run(1, r2.actor_id, r2.actor_seq, r2.epoch, r2.idempotency_key, r2.tool_call_id, r2.turn_json, r2.turn_digest, r2.actor_chain_digest, r2.global_chain_digest);
    ins.run(2, r1.actor_id, r1.actor_seq, r1.epoch, r1.idempotency_key, r1.tool_call_id, r1.turn_json, r1.turn_digest, r1.actor_chain_digest, r1.global_chain_digest);
  });

  cloneAndCheck("tampered-turn-raw", (db) => {
    const row = db.prepare("SELECT turn_json FROM native_history WHERE seq = 1").get();
    db.prepare("UPDATE native_history SET turn_json = ? WHERE seq = 1").run(row.turn_json.replace("return", "tamper"));
  });

  cloneAndCheck("tampered-turn-rehashed", (db) => {
    const row = db.prepare("SELECT turn_json FROM native_history WHERE seq = 1").get();
    const tampered = row.turn_json.replace("a-1", "a-1-x");
    db.prepare("UPDATE native_history SET turn_json = ?, turn_digest = ? WHERE seq = 1").run(tampered, world.sha256Hex(tampered));
  });

  cloneAndCheck("tampered-head-ledger", (db) => {
    rewriteHead(db, (payload) => {
      payload.historyLedger.count += 1;
    });
  });

  cloneAndCheck("tampered-head-digest", (db) => {
    rewriteHead(db, (payload) => {
      payload.historyLedger.digest = "0".repeat(64);
    });
  });

  const tamperCases = [
    ["user", (ref) => { ref.user.content += " "; }],
    ["prefix-count", (ref) => { ref.prefixCount = 0; }],
    ["prefix-digest", (ref) => { ref.prefixDigest = "f".repeat(64); }],
    ["tools-digest", (ref) => { ref.toolsDigest = "e".repeat(64); }],
    ["request-digest", (ref) => { ref.requestDigest = "d".repeat(64); }],
    [
      "user-rehashed",
      (ref, db) => {
        ref.user.content += " ";
        const prior = db
          .prepare("SELECT turn_json FROM native_history WHERE actor_id = ? AND actor_seq <= ? ORDER BY actor_seq ASC")
          .all(ref.actorId, ref.prefixCount)
          .flatMap((r) => JSON.parse(r.turn_json).messages);
        const tool = JSON.parse(world.canonicalJson(d.listMockAcceptances(db)[0].request.tools));
        ref.requestDigest = world.sha256Hex(world.canonicalJson({ tools: tool, messages: [...prior, ref.user] }));
      },
    ],
  ];

  for (const [name, fn] of tamperCases) {
    cloneAndCheckMock(
      `settled-ref-${name}`,
      (db) => {
        const row = db.prepare("SELECT seq, request_ref FROM mock_service WHERE seq = 2").get();
        const ref = JSON.parse(row.request_ref);
        fn(ref, db);
        db.prepare("UPDATE mock_service SET request_ref = ? WHERE seq = ?").run(world.canonicalJson(ref), row.seq);
      },
      { checkDeliver: false }
    );
    cloneAndCheckMock(
      `active-ref-${name}`,
      (db) => {
        const row = db.prepare("SELECT seq, request_ref FROM mock_service WHERE idempotency_key = ?").get(activeReceipt.key.idempotencyKey);
        const ref = JSON.parse(row.request_ref);
        fn(ref, db);
        db.prepare("UPDATE mock_service SET request_ref = ? WHERE seq = ?").run(world.canonicalJson(ref), row.seq);
      },
      { checkDeliver: true }
    );
  }
});

test("4. old-store readability, fail-closed schema boundaries, and oversized VM fault parity", (t) => {
  assert.throws(() => d.initStore(path.join(makeTempDir(), "bad.db"), baseConfig, { historyStorage: "bogus" }), /Invalid historyStorage/);

  // Pre-native v1 store stays readable/writable; adding stray native_history or historyLedger fails closed.
  const v1Pre = makeStore(t, baseConfig, { historyStorage: "inline" });
  withDb(v1Pre.file, (db) => {
    const rec = d.dispatchWake(db, "A", () => ({ source: "return self.wait()", lang: "py" }));
    assert.equal(d.deliverWakeReply(db, rec, { verifyMockService: true }).accepted, true);
    d.tick(db);
    assert.equal(d.inspectStore(db).head.nativeHistory, undefined);
    assert.deepEqual(d.listNativeHistory(db), []);
    const stray = path.join(v1Pre.dir, "stray.db");
    fs.copyFileSync(v1Pre.file, stray);
    withDb(stray, (s) => {
      s.exec("CREATE TABLE native_history (seq INTEGER PRIMARY KEY)");
      assert.throws(() => d.inspectStore(s), /Unexpected native_history/);
    });
    const badMeta = path.join(v1Pre.dir, "badmeta.db");
    fs.copyFileSync(v1Pre.file, badMeta);
    withDb(badMeta, (s) => {
      rewriteHead(s, (payload) => {
        payload.historyLedger = { count: 0, digest: "0".repeat(64), actors: {} };
      });
      assert.throws(() => d.inspectStore(s), /historyLedger/);
    });
  });

  // Inline v1 store with nativeHistory stays readable/writable; stray native_history fails closed.
  const v1Native = makeStore(t, baseConfig, { historyStorage: "inline" });
  withDb(v1Native.file, (db) => {
    assert.equal(d.deliverNativeWakeReply(db, d.dispatchNativeWake(db, "A", () => choice("v1-a", "return self.wait()"))).accepted, true);
    d.tick(db);
    d.tick(db);
    assert.equal(d.inspectStore(db).head.nativeHistory.length, 1);
    db.exec("CREATE TABLE native_history (seq INTEGER PRIMARY KEY)");
    assert.throws(() => d.inspectStore(db), /Unexpected native_history/);
  });

  // v2 store fails closed when native_history dropped or nativeHistory injected, and fails v1 format/request assumptions.
  const v2 = makeStore(t, baseConfig, { historyStorage: "ledger" });
  withDb(v2.file, (db) => {
    assert.equal(d.deliverNativeWakeReply(db, d.dispatchNativeWake(db, "A", () => choice("v2-a", "return self.wait()"))).accepted, true);
    d.tick(db);
    d.tick(db);
    const raw = JSON.parse(rawEnvelope(db));
    assert.notEqual(raw.payload.format, d.DISPATCHER_FORMAT);
    assert.equal(db.prepare("SELECT request FROM mock_service").get().request, null);

    const dropped = path.join(v2.dir, "dropped.db");
    fs.copyFileSync(v2.file, dropped);
    withDb(dropped, (s) => {
      s.exec("DROP TABLE native_history");
      assert.throws(() => d.inspectStore(s), /Missing native_history/);
    });

    const injected = path.join(v2.dir, "injected.db");
    fs.copyFileSync(v2.file, injected);
    withDb(injected, (s) => {
      const turns = d.listNativeHistory(s);
      rewriteHead(s, (payload) => {
        payload.nativeHistory = turns;
      });
      assert.throws(() => d.inspectStore(s), /must not embed nativeHistory/);
    });
  });

  // Oversized 24-doubling return faults A once across process exit while B moves and eats.
  const over = makeStore(t, baseConfig, { historyStorage: "ledger" });
  const bigCode = ['s = "x"', "i = 0", "while i < 24:", "    s = s + s", "    i = i + 1", "return s"].join("\n");
  const peerCode = 'picked = self.take(self.sense().nearby[0])\nself.eat(picked)\nreturn self.move("east")';
  runChildExit(
    over.file,
    `
    for (const [actor, program] of ${JSON.stringify([["A", bigCode], ["B", peerCode]])}) {
      const rec = d.dispatchNativeWake(db, actor, () => choice(actor, program));
      if (!d.deliverNativeWakeReply(db, rec).accepted) process.exit(1);
    }
    d.tick(db);
    exit();
    `
  );
  withDb(over.file, (db) => {
    const first = d.inspectStore(db);
    assert.equal(first.runtime.procs.get("A").status, "fault");
    assert.equal(first.head.wakes.A.vmError, "runtime_checkpoint_capacity");
    assert.deepEqual(d.recover(db).quarantined, []);
    d.tick(db);
    d.tick(db);
    d.tick(db);
    const { runtime, nativeHistory } = d.inspectStore(db);
    assert.equal(runtime.state.bodies.get("B").x, 5);
    assert.deepEqual(nativeHistory.map((turn) => turn.key.actorId), ["A", "B"]);
    const resultA = JSON.parse(nativeHistory[0].messages[2].content);
    assert.equal(resultA.status, "fault");
    assert.ok(!("value" in resultA));
    assert.deepEqual(world.replay(baseConfig, runtime.state.journal), runtime.state);
  });
});

test("5. immutable hold request anchors block tampered and cross-actor mock_service rows after reopen", (t) => {
  const nativeTool = require("../creature-native.cjs").tool;
  const emptyChainDigest = world.sha256Hex("genesis.native_history.empty.v1");

  function computeRefDigest(db, ref) {
    const prior = db
      .prepare("SELECT turn_json FROM native_history WHERE actor_id = ? AND actor_seq <= ? ORDER BY actor_seq ASC")
      .all(ref.actorId, ref.prefixCount)
      .flatMap((r) => JSON.parse(r.turn_json).messages);
    return world.sha256Hex(world.canonicalJson({ tools: [nativeTool], messages: [...prior, ref.user] }));
  }

  function actorPrefix(db, actorId, count = 0) {
    if (count === 0) return { prefixCount: 0, prefixDigest: emptyChainDigest };
    const row = db
      .prepare("SELECT actor_chain_digest FROM native_history WHERE actor_id = ? AND actor_seq = ?")
      .get(actorId, count);
    return { prefixCount: count, prefixDigest: row.actor_chain_digest };
  }

  function cloneReopenAndCheck(srcFile, dir, label, mutate, checkFn) {
    const copy = path.join(dir, `${label}.db`);
    fs.copyFileSync(srcFile, copy);
    withDb(copy, mutate);
    withDb(copy, (db) => {
      checkFn(db);
    });
  }

  function forgeUserTamper(db, idempotencyKey) {
    const row = db.prepare("SELECT seq, request_ref FROM mock_service WHERE idempotency_key = ?").get(idempotencyKey);
    const ref = JSON.parse(row.request_ref);
    ref.user.content += " ";
    ref.requestDigest = computeRefDigest(db, ref);
    db.prepare("UPDATE mock_service SET request_ref = ? WHERE seq = ?").run(world.canonicalJson(ref), row.seq);
  }

  function forgeCrossActor(db, idempotencyKey, newActorId, prefixCount = 0) {
    const row = db.prepare("SELECT seq, binding, request_ref, receipt FROM mock_service WHERE idempotency_key = ?").get(idempotencyKey);
    const binding = JSON.parse(row.binding);
    const ref = JSON.parse(row.request_ref);
    const receipt = JSON.parse(row.receipt);
    binding.actorId = newActorId;
    receipt.key.actorId = newActorId;
    ref.actorId = newActorId;
    const prefix = actorPrefix(db, newActorId, prefixCount);
    ref.prefixCount = prefix.prefixCount;
    ref.prefixDigest = prefix.prefixDigest;
    ref.requestDigest = computeRefDigest(db, ref);
    db.prepare("UPDATE mock_service SET binding = ?, request_ref = ?, receipt = ? WHERE seq = ?").run(
      world.canonicalJson(binding),
      world.canonicalJson(ref),
      world.canonicalJson(receipt),
      row.seq
    );
  }

  function assertUntouchedReopen(file, scene, expectedDigests) {
    withDb(file, (db) => {
      assert.deepEqual(d.recover(db).quarantined, []);
      const rows = d.listMockAcceptances(db);
      assert.deepEqual(
        rows.map((r) => ({ id: r.idempotencyKey, digest: world.sha256Hex(world.canonicalJson(r.request)) })),
        expectedDigests
      );
      const { runtime } = d.inspectStore(db);
      assert.deepEqual(world.replay(scene, runtime.state.journal), runtime.state);
    });
  }

  // 5a: failed ("format") wake A1 replaced by settled A2 (A1 no longer active slot, no closed native_history).
  const failed = makeStore(t);
  let a1FailedKey;
  let failedDigests;
  withDb(failed.file, (db) => {
    const malformed = choice("bad", "return 1");
    malformed.message.tool_calls[0].function.arguments = '{"code":"return 1","code":"return 2"}';
    const rec1 = d.dispatchNativeWake(db, "A", () => malformed);
    a1FailedKey = rec1.key.idempotencyKey;
    assert.equal(d.deliverNativeWakeReply(db, rec1).reason, "format");
    const rec2 = d.dispatchNativeWake(db, "A", () => choice("a-2", "return self.wait()"));
    assert.equal(d.deliverNativeWakeReply(db, rec2).accepted, true);
    d.tick(db);
    d.tick(db);
    failedDigests = d.listMockAcceptances(db).map((r) => ({
      id: r.idempotencyKey,
      digest: world.sha256Hex(world.canonicalJson(r.request)),
    }));
  });
  assertUntouchedReopen(failed.file, baseConfig, failedDigests);
  cloneReopenAndCheck(
    failed.file,
    failed.dir,
    "failed-user-rehashed",
    (db) => forgeUserTamper(db, a1FailedKey),
    (db) => {
      d.recover(db);
      assert.throws(() => d.listMockAcceptances(db), /Invalid mock_service request_ref/);
    }
  );
  cloneReopenAndCheck(
    failed.file,
    failed.dir,
    "failed-cross-actor",
    (db) => forgeCrossActor(db, a1FailedKey, "B", 0),
    (db) => {
      d.recover(db);
      assert.throws(() => d.listMockAcceptances(db), /Invalid mock_service binding/);
    }
  );
  cloneReopenAndCheck(
    failed.file,
    failed.dir,
    "failed-downgrade-inline",
    (db) => {
      const orig = d.listMockAcceptances(db).find((r) => r.idempotencyKey === a1FailedKey);
      db.prepare("UPDATE mock_service SET request = ?, request_ref = NULL WHERE idempotency_key = ?").run(
        world.canonicalJson(orig.request),
        a1FailedKey
      );
    },
    (db) => {
      d.recover(db);
      assert.throws(() => d.listMockAcceptances(db), /Invalid mock_service request_ref storage/);
    }
  );

  // 5b: superseded & replaced wake A1 (in quarantine, not active slot, no closed native_history).
  const superseded = makeStore(t);
  let a1SupKey;
  let supDigests;
  withDb(superseded.file, (db) => {
    const rec1 = d.dispatchNativeWake(db, "A", () => choice("a-1-sup", "return self.wait()"));
    a1SupKey = rec1.key.idempotencyKey;
    const b1 = d.dispatchNativeWake(db, "B", () => choice("b-1-take", "return self.take(self.sense().nearby[0])"));
    assert.equal(d.deliverNativeWakeReply(db, b1).accepted, true);
    const t1 = d.tick(db, { stimulus: { strength: 3, senseThreshold: 1, interruptThreshold: 3 } });
    assert.ok(t1.sensedNow.some((e) => e.actor === "A"));
    assert.equal(d.inspectStore(db).head.wakes.A.superseded, true);
    const rec2 = d.dispatchNativeWake(db, "A", () => choice("a-2-rep", "return self.wait()"), { replace: true });
    assert.equal(d.deliverNativeWakeReply(db, rec2).accepted, true);
    d.tick(db);
    d.tick(db);
    supDigests = d.listMockAcceptances(db).map((r) => ({
      id: r.idempotencyKey,
      digest: world.sha256Hex(world.canonicalJson(r.request)),
    }));
  });
  assertUntouchedReopen(superseded.file, baseConfig, supDigests);
  cloneReopenAndCheck(
    superseded.file,
    superseded.dir,
    "sup-user-rehashed",
    (db) => forgeUserTamper(db, a1SupKey),
    (db) => {
      d.recover(db);
      assert.throws(() => d.listMockAcceptances(db), /Invalid mock_service request_ref/);
    }
  );
  cloneReopenAndCheck(
    superseded.file,
    superseded.dir,
    "sup-cross-actor",
    (db) => forgeCrossActor(db, a1SupKey, "B", 0),
    (db) => {
      d.recover(db);
      assert.throws(() => d.listMockAcceptances(db), /Invalid mock_service binding/);
    }
  );

  // 5c: quarantined (recover) A1, settled B1 cross-actor impersonation, orphan row, and tampered inline compiler row.
  const scene = { ...baseConfig, items: ["stick", "fiber"].map((type) => ({ id: type, type, holder: "A" })) };
  const extra = makeStore(t, scene);
  let qKey;
  let settledBKey;
  let extraDigests;
  withDb(extra.file, (db) => {
    const lost = d.dispatchNativeWake(db, "A", () => choice("a-lost", "return self.wait()"));
    qKey = lost.key.idempotencyKey;
    assert.equal(d.recover(db).quarantined[0].idempotencyKey, qKey);
    const b1 = d.dispatchNativeWake(db, "B", () => choice("b-settled", "return self.wait()"));
    settledBKey = b1.key.idempotencyKey;
    assert.equal(d.deliverNativeWakeReply(db, b1).accepted, true);
    d.tick(db);
    d.tick(db);
    extraDigests = d.listMockAcceptances(db).map((r) => ({
      id: r.idempotencyKey,
      digest: world.sha256Hex(world.canonicalJson(r.request)),
    }));
  });
  assertUntouchedReopen(extra.file, scene, extraDigests);
  cloneReopenAndCheck(
    extra.file,
    extra.dir,
    "quarantined-user-rehashed",
    (db) => forgeUserTamper(db, qKey),
    (db) => {
      d.recover(db);
      assert.throws(() => d.listMockAcceptances(db), /Invalid mock_service request_ref/);
    }
  );
  cloneReopenAndCheck(
    extra.file,
    extra.dir,
    "quarantined-cross-actor",
    (db) => forgeCrossActor(db, qKey, "B", 1),
    (db) => {
      d.recover(db);
      assert.throws(() => d.listMockAcceptances(db), /Invalid mock_service binding/);
    }
  );
  cloneReopenAndCheck(
    extra.file,
    extra.dir,
    "settled-cross-actor",
    (db) => forgeCrossActor(db, settledBKey, "A", 0),
    (db) => {
      d.recover(db);
      assert.throws(() => d.listMockAcceptances(db), /Invalid mock_service binding/);
    }
  );
  cloneReopenAndCheck(
    extra.file,
    extra.dir,
    "orphan-row",
    (db) => {
      const row = db.prepare("SELECT kind, binding, request_ref, receipt FROM mock_service WHERE idempotency_key = ?").get(settledBKey);
      const binding = JSON.parse(row.binding);
      binding.idempotencyKey = `${binding.incarnationId}/B/wake/99`;
      binding.epoch = 99;
      db.prepare("INSERT INTO mock_service(idempotency_key, kind, binding, request_ref, receipt) VALUES (?, ?, ?, ?, ?)").run(
        binding.idempotencyKey,
        row.kind,
        world.canonicalJson(binding),
        row.request_ref,
        row.receipt
      );
    },
    (db) => {
      d.recover(db);
      assert.throws(() => d.listMockAcceptances(db), /Invalid mock_service binding/);
    }
  );

  // Tampered inline compiler_proposal request on v2 fails both listMockAcceptances and deliverCompilerReply.
  const comp = makeStore(t, scene);
  let compReceipt;
  withDb(comp.file, (db) => {
    const proposeCode = [
      "v = self.sense()",
      "for it in v.self.items:",
      '    if it.kind == "stick":',
      "        s = it",
      '    if it.kind == "fiber":',
      "        f = it",
      'return v.self.workshop.propose([{"item": s, "qty": 1}, {"item": f, "qty": 1}], "bind", "harvest hook")',
    ].join("\n");
    const a1 = d.dispatchNativeWake(db, "A", () => choice("make-a", proposeCode));
    assert.equal(d.deliverNativeWakeReply(db, a1).accepted, true);
    d.tick(db);
    compReceipt = d.dispatchCompiler(db, "A", () => '{"status":"reject"}');
    const row = db.prepare("SELECT seq, request FROM mock_service WHERE idempotency_key = ?").get(compReceipt.key.idempotencyKey);
    const tampered = JSON.parse(row.request);
    tampered.goal = "forged-goal";
    db.prepare("UPDATE mock_service SET request = ? WHERE seq = ?").run(world.canonicalJson(tampered), row.seq);
    assert.throws(() => d.listMockAcceptances(db), /Invalid mock_service inline request digest/);
    assert.throws(() => d.deliverCompilerReply(db, compReceipt, { verifyMockService: true }), /mock mismatch/);
  });
});

test("6. active native slot lang/user tampering, closed-turn digest mismatch, and restart rollback fail closed", async (t) => {
  function assertAllReadAndWriteClosed(file, { deliverReceipt = null, expectedRows = null } = {}) {
    withDb(file, (db) => {
      assert.throws(() => d.inspectStore(db), /./, "inspectStore");
      assert.throws(() => d.recover(db), /./, "recover");
      assert.throws(() => d.tick(db), /./, "tick");
      assert.throws(() => d.listNativeHistory(db), /./, "listNativeHistory");
      assert.throws(() => d.listMockAcceptances(db), /./, "listMockAcceptances");
      if (deliverReceipt) {
        assert.throws(() => d.deliverNativeWakeReply(db, deliverReceipt), /./, "deliverNativeWakeReply");
      }
      if (expectedRows !== null) {
        assert.equal(db.prepare("SELECT count(*) n FROM native_history").get().n, expectedRows);
      }
    });
  }

  function cloneMutateHead(srcFile, dir, label, mutate) {
    const copy = path.join(dir, `${label}.db`);
    fs.copyFileSync(srcFile, copy);
    withDb(copy, (db) => rewriteHead(db, mutate));
    return copy;
  }

  // 6a: Counterexample 1 & 2 at "sent" stage (including JS-only reply, coordinated lang+user rewrite,
  // forged canonical user payload, non-canonical user payload, and stripped slot.native).
  const sentStore = makeStore(t);
  let jsReceipt;
  withDb(sentStore.file, (db) => {
    jsReceipt = d.dispatchNativeWake(db, "A", () => choice("js-only", "return self.wait();"), { lang: "py" });
  });
  assertAllReadAndWriteClosed(
    cloneMutateHead(sentStore.file, sentStore.dir, "sent-lang-flip", (payload) => {
      payload.wakes.A.native.lang = "js";
    }),
    { deliverReceipt: jsReceipt, expectedRows: 0 }
  );
  assertAllReadAndWriteClosed(
    cloneMutateHead(sentStore.file, sentStore.dir, "sent-lang-and-user-flip", (payload) => {
      payload.wakes.A.native.lang = "js";
      const userPayload = JSON.parse(payload.wakes.A.native.user.content);
      userPayload.lang = "js";
      payload.wakes.A.native.user.content = world.canonicalJson(userPayload);
    }),
    { deliverReceipt: jsReceipt, expectedRows: 0 }
  );
  assertAllReadAndWriteClosed(
    cloneMutateHead(sentStore.file, sentStore.dir, "sent-user-forged", (payload) => {
      const userPayload = JSON.parse(payload.wakes.A.native.user.content);
      userPayload.view.self.E = 999;
      payload.wakes.A.native.user.content = world.canonicalJson(userPayload);
    }),
    { deliverReceipt: jsReceipt, expectedRows: 0 }
  );
  assertAllReadAndWriteClosed(
    cloneMutateHead(sentStore.file, sentStore.dir, "sent-user-noncanonical", (payload) => {
      payload.wakes.A.native.user.content += " ";
    }),
    { deliverReceipt: jsReceipt, expectedRows: 0 }
  );
  const stripped = cloneMutateHead(sentStore.file, sentStore.dir, "sent-stripped-native", (payload) => {
    delete payload.wakes.A.native;
  });
  assertAllReadAndWriteClosed(stripped, { deliverReceipt: jsReceipt, expectedRows: 0 });
  withDb(stripped, (db) => {
    assert.throws(
      () => d.deliverWakeReply(db, { key: jsReceipt.key, program: { source: "return self.wait()", lang: "py" } }),
      /./
    );
  });

  // 6b: Quarantined "unknown" slot rejects lang and user tampering across reopen.
  const qStore = makeStore(t);
  withDb(qStore.file, (db) => {
    d.dispatchNativeWake(db, "A", () => choice("q-py", "return self.wait()"), { lang: "py" });
    assert.equal(d.recover(db).quarantined.length, 1);
  });
  assertAllReadAndWriteClosed(
    cloneMutateHead(qStore.file, qStore.dir, "unknown-lang-flip", (payload) => {
      payload.wakes.A.native.lang = "js";
    }),
    { expectedRows: 0 }
  );
  assertAllReadAndWriteClosed(
    cloneMutateHead(qStore.file, qStore.dir, "unknown-user-forged", (payload) => {
      const userPayload = JSON.parse(payload.wakes.A.native.user.content);
      userPayload.view.self.S = 1;
      payload.wakes.A.native.user.content = world.canonicalJson(userPayload);
    }),
    { expectedRows: 0 }
  );

  // 6c: "ready" stage rejects lang flip (with matching receipt.program.lang flip) and user tamper.
  const readyStore = makeStore(t);
  withDb(readyStore.file, (db) => {
    const rec = d.dispatchNativeWake(db, "A", () => choice("r-py", "return self.wait()"), { lang: "py" });
    assert.equal(d.deliverNativeWakeReply(db, rec).accepted, true);
  });
  assertAllReadAndWriteClosed(
    cloneMutateHead(readyStore.file, readyStore.dir, "ready-lang-flip", (payload) => {
      payload.wakes.A.native.lang = "js";
      payload.wakes.A.receipt.program.lang = "js";
    }),
    { expectedRows: 0 }
  );
  assertAllReadAndWriteClosed(
    cloneMutateHead(readyStore.file, readyStore.dir, "ready-user-forged", (payload) => {
      const userPayload = JSON.parse(payload.wakes.A.native.user.content);
      userPayload.view.self.E = 777;
      payload.wakes.A.native.user.content = world.canonicalJson(userPayload);
    }),
    { expectedRows: 0 }
  );

  // 6d: "settled" stage with non-empty prior history prefix: lang flip, user tamper before terminal tick,
  // re-chained closed-turn user tamper leaving hold.requestDigest intact, and clean SIGKILL rollback + recovery.
  const settledStore = makeStore(t);
  withDb(settledStore.file, (db) => {
    const r1 = d.dispatchNativeWake(db, "A", () => choice("turn-1", "return self.wait()"), { lang: "py" });
    assert.equal(d.deliverNativeWakeReply(db, r1).accepted, true);
    d.tick(db);
    d.tick(db);
    const r2 = d.dispatchNativeWake(db, "A", () => choice("turn-2", "return self.take(self.sense().nearby[0])"), { lang: "py" });
    assert.equal(d.deliverNativeWakeReply(db, r2).accepted, true);
    d.tick(db);
    assert.equal(d.inspectStore(db).head.wakes.A.status, "settled");
    assert.equal(db.prepare("SELECT count(*) n FROM native_history").get().n, 1);
  });
  assertAllReadAndWriteClosed(
    cloneMutateHead(settledStore.file, settledStore.dir, "settled-lang-flip", (payload) => {
      payload.wakes.A.native.lang = "js";
    }),
    { expectedRows: 1 }
  );
  assertAllReadAndWriteClosed(
    cloneMutateHead(settledStore.file, settledStore.dir, "settled-user-forged", (payload) => {
      const userPayload = JSON.parse(payload.wakes.A.native.user.content);
      userPayload.view.self.E = 555;
      payload.wakes.A.native.user.content = world.canonicalJson(userPayload);
    }),
    { expectedRows: 1 }
  );

  const rehashedClosed = path.join(settledStore.dir, "closed-user-rehashed.db");
  fs.copyFileSync(settledStore.file, rehashedClosed);
  withDb(rehashedClosed, (db) => {
    const row = db.prepare("SELECT * FROM native_history WHERE seq = 1").get();
    const turn = JSON.parse(row.turn_json);
    const userPayload = JSON.parse(turn.messages[0].content);
    userPayload.view.self.E = 123;
    turn.messages[0].content = world.canonicalJson(userPayload);
    const turnJson = world.canonicalJson(turn);
    const turnDigest = world.sha256Hex(turnJson);
    const emptyDigest = world.sha256Hex("genesis.native_history.empty.v1");
    const actorChain = world.sha256Hex(
      world.canonicalJson({
        prev: emptyDigest,
        actorId: row.actor_id,
        actorSeq: row.actor_seq,
        epoch: row.epoch,
        idempotencyKey: row.idempotency_key,
        toolCallId: row.tool_call_id,
        turnDigest,
      })
    );
    const globalChain = world.sha256Hex(
      world.canonicalJson({
        prev: emptyDigest,
        seq: row.seq,
        actorId: row.actor_id,
        actorSeq: row.actor_seq,
        epoch: row.epoch,
        idempotencyKey: row.idempotency_key,
        toolCallId: row.tool_call_id,
        turnDigest,
      })
    );
    db.prepare(
      "UPDATE native_history SET turn_json = ?, turn_digest = ?, actor_chain_digest = ?, global_chain_digest = ? WHERE seq = 1"
    ).run(turnJson, turnDigest, actorChain, globalChain);
    rewriteHead(db, (payload) => {
      payload.historyLedger.digest = globalChain;
      payload.historyLedger.actors.A.digest = actorChain;
    });
  });
  assertAllReadAndWriteClosed(rehashedClosed, { expectedRows: 1 });

  // Untouched settled store survives real Windows SIGKILL before terminal commit, rolls back to 1 row, then completes cleanly.
  await spawnAndKill(settledStore.file, "d.tick(db, { onBeforeCommit: arm });");
  withDb(settledStore.file, (db) => {
    assert.deepEqual(d.recover(db).quarantined, []);
    assert.equal(db.prepare("SELECT count(*) n FROM native_history").get().n, 1);
    d.tick(db);
    const { runtime, nativeHistory } = d.inspectStore(db);
    assert.equal(nativeHistory.length, 2);
    assert.equal(db.prepare("SELECT count(*) n FROM native_history").get().n, 2);
    assert.equal(d.listMockAcceptances(db).length, 2);
    assert.deepEqual(world.replay(baseConfig, runtime.state.journal), runtime.state);
  });
});
