// Original offline experiment. Internal reuse and failure model in README.md.
"use strict";
const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const { createRuntime, stepRuntimeTick, reconcileUnknownJob } = require("../async-runtime-queue/queue.cjs");
const { serializeCheckpoint, restoreCheckpoint, sha256Hex, canonicalJson } = require("../async-runtime-queue/checkpoint.cjs");
const { permissionContentionScenario } = require("../async-runtime-queue/frozen_samples.cjs");

function check(ok, reason) {
  if (!ok) throw new Error(reason);
}

function cut(point) {
  if (process.env.DEMIURGE_OFFLINE_CRASH === point) process.kill(process.pid, "SIGKILL");
}

function save(db, rt, revision) {
  const body = JSON.stringify(serializeCheckpoint(rt));
  db.prepare("INSERT OR REPLACE INTO head VALUES (1, ?, ?, ?)").run(
    revision, body, sha256Hex(revision + ":" + body)
  );
}

function load(db) {
  const { revision, body, digest } = db.prepare("SELECT * FROM head WHERE id=1").get();
  check(sha256Hex(revision + ":" + body) === digest, "damaged checkpoint");
  return { revision, snapshot: JSON.parse(body) };
}

const fields = ["incarnationId", "runGeneration", "jobId", "idempotencyKey", "actorId", "epoch", "kind"];

function identity(job) {
  return Object.fromEntries(fields.map(key => [key, job[key]]));
}

// Independent mock acceptance transaction. Deliberately no deduplication here.
function accept(db, job) {
  const receipt = {
    ...identity(job),
    receiptId: randomUUID(), ok: true, intent: { op: "harvest", dir: "east" },
  };
  db.prepare("INSERT INTO mock(receipt) VALUES (?)").run(canonicalJson(receipt));
  cut("accepted");
}

function run(db, command, arg) {
  db.exec("PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL; BEGIN IMMEDIATE");
  let outgoing;
  if (command === "init") {
    db.exec(`CREATE TABLE head(id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER, body TEXT, digest TEXT);
             CREATE TABLE mock(receipt TEXT NOT NULL)`);
    const fixture = permissionContentionScenario();
    fixture.bodies = fixture.bodies.slice(0, 1);
    save(db, createRuntime(fixture, { wakeKind: "wake_intent" }), 0);
  } else if (command !== "status") {
    const { revision, snapshot } = load(db);
    // Only the DB head can restore the world. No caller-supplied snapshot.
    const rt = restoreCheckpoint(snapshot);
    const slot = rt.creatures.get("A");
    if (command === "dispatch") {
      check(String(revision) === arg, "stale revision");
      check(!slot.unresolvedWake, "unknown outcome");
      const { dispatchedIds } = stepRuntimeTick(rt);
      check(dispatchedIds.length === 1, "expected one wake");
      outgoing = rt.queue.jobs.get(dispatchedIds[0]);
      check(outgoing.status === "in_flight" && !snapshot.queue.jobs.some(([id, job]) =>
        id === outgoing.jobId || job.idempotencyKey === outgoing.idempotencyKey), "reused identity");
    } else if (command === "settle") {
      const receipt = JSON.parse(arg);
      const job = rt.queue.jobs.get(slot.unresolvedWake?.jobId);
      check(job && fields.every(key => job[key] === receipt[key]), "unbound receipt");
      // This fixture can compare against the actual offline service record.
      check(db.prepare("SELECT 1 FROM mock WHERE receipt=?").get(canonicalJson(receipt)), "unconfirmed receipt");
      const result = reconcileUnknownJob(rt, "A", "wake", { outcome: "apply_reconciled", receipt });
      check(result.ok, result.reason);
      check(stepRuntimeTick(rt).dispatchedIds.length === 0, "unexpected outbound");
    } else {
      check(command === "recover", "unknown command");
    }
    save(db, rt, revision + 1);
    cut(command + "-before-commit");
  }
  db.exec("COMMIT");
  cut(command + "-committed");
  // Never scan or drain old jobs. Only this successful writer may submit once.
  if (outgoing) accept(db, outgoing);
  db.exec("BEGIN"); // consistent status across concurrent writers

  const { revision, snapshot } = load(db);
  const slot = snapshot.creatures[0][1];
  const unknown = slot.unresolvedWake?.jobId ?? slot.activeWakeJobId;
  const status = {
    pending: unknown ? identity(new Map(snapshot.queue.jobs).get(unknown)) : null,
    revision, incarnationId: snapshot.incarnationId,
    unknown: unknown ?? null, jobs: snapshot.queue.jobs.map(([id]) => id),
    decisions: snapshot.queue.reconciledDecisions.length,
    harvested: snapshot.world.stats.berriesHarvested, worldDigest: snapshot.digests.worldDigest,
    receipts: db.prepare("SELECT receipt FROM mock ORDER BY rowid").all().map(row => JSON.parse(row.receipt)),
  };
  db.exec("COMMIT");
  return status;
}

function main([file, command, arg, ...rest]) {
  check(file && file !== ":memory:" && !file.startsWith("file:") && command &&
    rest.length === 0 && (["dispatch", "settle"].includes(command) === (arg !== undefined)),
    "usage: node cli.cjs DB init|status|recover|dispatch REVISION|settle JSON");
  if (command === "init") fs.closeSync(fs.openSync(file, "wx", 0o600));
  else check(fs.statSync(file).isFile(), "missing database");
  const db = new DatabaseSync(file);
  try {
    console.log(JSON.stringify(run(db, command, arg)));
  } finally {
    db.close(); // rolls back any open transaction on rejection
  }
}

try {
  main(process.argv.slice(2));
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
