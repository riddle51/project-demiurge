"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync, execFile } = require("node:child_process");
const { promisify } = require("node:util");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

function setup(t) {
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "outbox-"));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const file = path.join(dir, "state.db");
  const args = (command, arg) => [path.join(__dirname, "cli.cjs"), file, command,
    ...(arg === undefined ? [] : [JSON.stringify(arg)])];
  function call(command, arg, expected) {
    const result = spawnSync(process.execPath, args(command, arg), {
      encoding: "utf8", timeout: 15000,
      env: { DEMIURGE_OFFLINE_CRASH: typeof expected === "string" ? expected : "" },
    });
    assert.ifError(result.error);
    if (typeof expected === "string") {
      assert.equal(result.signal, "SIGKILL", result.stderr);
    } else if (expected) {
      assert.equal(result.status, 1);
      assert.match(result.stderr, expected);
    } else {
      assert.equal(result.status, 0, result.stderr);
      return JSON.parse(result.stdout);
    }
  }
  async function race(command, arg, rejection) {
    const results = await Promise.allSettled([1, 2].map(() =>
      promisify(execFile)(process.execPath, args(command, arg), { env: {}, timeout: 15000 })));
    const errors = results.filter(r => r.status === "rejected");
    assert.equal(errors.length, 1);
    assert.match(errors[0].reason.stderr, rejection);
    return call("status");
  }
  return { call, race, file, initial: call("init") };
}

test("uncommitted dispatch rolls back without acceptance", t => {
  const { call, initial } = setup(t);
  call("dispatch", 0, "dispatch-before-commit");
  assert.deepEqual(call("status"), initial);
  assert.equal(call("dispatch", 0).receipts.length, 1);
});

for (const point of ["dispatch-committed", "accepted"]) {
  test(point + " survives repeated recovery without resend", t => {
    const { call, initial } = setup(t);
    call("dispatch", 0, point);
    const first = call("status");
    assert.equal(first.jobs.length, 1);
    assert.equal(first.unknown, first.jobs[0]);
    assert.equal(first.receipts.length, Number(point === "accepted"));
    const second = call("recover");
    const third = call("recover");
    assert.equal(new Set([initial, first, second, third].map(s => s.incarnationId)).size, 4);
    assert.equal(third.unknown, first.unknown);
    assert.deepEqual(third.pending, first.pending);
    assert.equal(first.pending.jobId, first.unknown);
    assert.equal(first.pending.incarnationId, first.incarnationId);
    assert.ok(first.pending.idempotencyKey);
    call("dispatch", initial.revision, /stale revision/);
    call("dispatch", third.revision, /unknown outcome/);
    assert.deepEqual(call("status"), third);
    assert.deepEqual(third.receipts, first.receipts);
    if (first.receipts.length) {
      assert.equal(call("settle", first.receipts[0]).harvested, 1);
    }
  });
}

for (const point of ["settle-before-commit", "settle-committed"]) {
  test(point + " keeps decision and world atomic", t => {
    const { call } = setup(t);
    const before = call("dispatch", 0);
    const receipt = before.receipts[0];
    call("settle", receipt, point);
    const after = call("status");
    if (point === "settle-before-commit") {
      assert.deepEqual(after, before);
      call("settle", receipt);
    } else {
      assert.equal(after.decisions, 1);
      assert.equal(after.harvested, 1);
    }
    const stable = call("recover");
    assert.equal(stable.unknown, null);
    assert.equal(stable.decisions, 1);
    assert.equal(stable.harvested, 1);
    call("settle", receipt, /unbound/);
    call("dispatch", 0, /stale/);
    assert.deepEqual(call("status"), stable);
  });
}

test("wrong identity, changed content and prior receipt cannot settle", t => {
  const { call } = setup(t);
  const sent = call("dispatch", 0);
  const receipt = sent.receipts[0];
  for (const key of Object.keys(receipt)) {
    call("settle", { ...receipt, [key]: null }, /unbound|unconfirmed/);
  }
  assert.deepEqual(call("status"), sent);
  const settled = call("settle", receipt);
  const next = call("dispatch", settled.revision);
  for (const key of ["jobId", "incarnationId", "idempotencyKey"]) {
    assert.notEqual(next.receipts[1][key], receipt[key]);
  }
  call("settle", receipt, /unbound/);
  assert.deepEqual(call("status"), next);
  assert.equal(call("settle", next.receipts[1]).decisions, 2);
});

test("two writers produce one acceptance and one settlement", async t => {
  const { race } = setup(t);
  const sent = await race("dispatch", 0, /stale/);
  assert.equal(sent.receipts.length, 1);
  const settled = await race("settle", sent.receipts[0], /unbound/);
  assert.equal(settled.decisions, 1);
  assert.equal(settled.harvested, 1);
});

test("no reset or silent repair of damaged authority", t => {
  const { call, file } = setup(t);
  call("dispatch", 0);
  call("init", undefined, /EEXIST/);
  const db = new DatabaseSync(file);
  db.exec("UPDATE head SET revision=0");
  db.close();
  call("recover", undefined, /damaged checkpoint/);
  call("dispatch", 0, /damaged checkpoint/);
});
