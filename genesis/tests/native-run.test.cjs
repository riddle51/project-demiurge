"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const d = require("../creature-dispatcher.cjs");
const world = require("../creature-world.cjs");

const config = {
  map: Array(7).fill("......."), visibility: 2, manufacturing: true, initialConflictOffset: 0,
  bodies: [{ id: "A", x: 2, z: 2, S: 80, E: 40 }, { id: "B", x: 4, z: 2, S: 80, E: 40 }],
  bushes: [{ id: "hidden-plant", x: 3, z: 2, berries: 1 }],
};

function fixture(scene = config) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "genesis-run-"));
  const file = path.join(dir, "test.db");
  d.initStore(file, scene);
  return file;
}

function open(t, file) {
  const db = d.openStore(file);
  t.after(() => {
    db.close();
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
  });
  return db;
}

function choice(id, code) {
  return { finish_reason: "tool_calls", message: {
    role: "assistant", content: null, reasoning_content: "discard-me",
    tool_calls: [{ id, type: "function", function: { name: "run", arguments: JSON.stringify({ code }, null, 2) } }],
  } };
}

function cut(file, script) {
  const child = spawnSync(process.execPath, ["-e", `
    const d = require("./creature-dispatcher.cjs");
    const db = d.openStore(process.argv[1]);
    const choice = ${choice};
    const exit = () => process.exit(71);
    d.recover(db);
    ${script}
  `, file], { cwd: path.join(__dirname, ".."), encoding: "utf8", timeout: 15000,
    env: { SystemRoot: process.env.SystemRoot } });
  assert.equal(child.status, 71, child.stderr);
}

test("one installation and exact next request across committed and uncommitted process exits", t => {
  const file = fixture();
  const reply = choice("take-1", "picked = self.take(self.sense().nearby[0])\nreturn picked");
  cut(file, `d.deliverNativeWakeReply(db, d.dispatchNativeWake(db, "A", () => (${JSON.stringify(reply)}))); exit();`);
  cut(file, 'd.tick(db); exit();');
  cut(file, 'd.tick(db, { onBeforeCommit: exit });');
  cut(file, `
    const { head, runtime } = d.inspectStore(db);
    if (head.nativeHistory.length || runtime.state.tick !== 1 || runtime.actions.get("A") !== 1) process.exit(1);
    d.tick(db); exit();
  `);
  const db = open(t, file);
  d.recover(db);
  d.recover(db);
  d.tick(db);
  const { head, runtime } = d.inspectStore(db);
  assert.equal(runtime.wakes.get("A"), 1);
  assert.equal(runtime.actions.get("A"), 1);
  assert.deepEqual(world.replay(config, runtime.state.journal), runtime.state);
  assert.equal(head.nativeHistory.length, 1);
  const [user, assistant, tool] = head.nativeHistory[0].messages;
  assert.deepEqual(assistant.tool_calls, reply.message.tool_calls);
  assert.equal(tool.tool_call_id, "take-1");
  const result = JSON.parse(tool.content);
  assert.equal(result.status, "return");
  assert.equal(result.value.ok, true);
  assert.equal(head.settledLog[0].result.op, "harvest");
  assert.deepEqual([result.wake, result.observedTick, result.startedTick, result.completedTick], [1, 0, 0, 2]);
  const [row] = d.listMockAcceptances(db);
  assert.equal(row.request.tools[0].function.name, "run");
  assert.deepEqual(structuredClone(row.request.messages), [user]);
  assert.throws(() => d.deliverNativeWakeReply(db, row.receipt), /inactive/);
  const next = d.dispatchNativeWake(db, "A", () => reply);
  assert.equal(d.deliverNativeWakeReply(db, next).reason, "duplicate_call_id");
  const rows = d.listMockAcceptances(db);
  assert.equal(rows.length, 2);
  assert.deepEqual(structuredClone(rows[1].request.messages.slice(0, -1)), [user, assistant, tool]);
  assert.doesNotMatch(JSON.stringify(rows), /discard-me|hidden-plant/);
});

test("strict admission, compile rejection and VM fault keep identities and no invented settlement", t => {
  const db = open(t, fixture());
  const send = reply => d.dispatchNativeWake(db, "A", () => reply);
  const malformed = choice("bad", "return 1");
  malformed.message.tool_calls[0].function.arguments = '{"code":"return 1","code":"return 2"}';
  for (const reply of [malformed, { ...choice("short", "return 1"), finish_reason: "length" },
    { finish_reason: "stop", message: { role: "assistant", refusal: "no" } }]) {
    assert.equal(d.deliverNativeWakeReply(db, send(reply)).accepted, false);
  }
  const invalid = send(choice("syntax", "break"));
  assert.equal(d.deliverNativeWakeReply(db, invalid).reason, "compile_error");
  const fault = send(choice("runtime", "return private_name"));
  assert.throws(() => d.deliverNativeWakeReply(db, invalid), /inactive/);
  assert.throws(() => d.deliverWakeReply(db, { key: fault.key, program: { source: "return 2" } }), /inactive/);
  const forged = structuredClone(fault);
  forged.reply.assistant.tool_calls[0].id = "wrong";
  assert.throws(() => d.deliverNativeWakeReply(db, forged), /mock mismatch/);
  assert.equal(d.deliverNativeWakeReply(db, fault).accepted, true);
  assert.throws(() => d.deliverNativeWakeReply(db, fault), /inactive/);
  d.tick(db);
  const claim = send(choice("claim", 'return {"ok": True}'));
  d.deliverNativeWakeReply(db, claim);
  d.tick(db);
  const { head, runtime } = d.inspectStore(db);
  assert.equal(runtime.wakes.get("A"), 2);
  assert.deepEqual(head.settledLog, []);
  const tools = head.nativeHistory.map(turn => turn.messages[2]);
  assert.deepEqual(tools.map(tool => tool.tool_call_id), ["syntax", "runtime", "claim"]);
  assert.deepEqual(tools.map(tool => JSON.parse(tool.content).status), ["compile_error", "fault", "return"]);
  assert.doesNotMatch(tools[1].content, /private_name|value/);
  assert.deepEqual(JSON.parse(tools[2].content).value, { ok: true });
});

test("lost admission is quarantined across restart while another Creature advances", t => {
  const file = fixture();
  cut(file, 'd.dispatchNativeWake(db, "A", () => choice("lost", "return 1")); exit();');
  const db = open(t, file);
  assert.equal(d.recover(db).quarantined.length, 1);
  const [old] = d.listMockAcceptances(db);
  assert.throws(() => d.deliverNativeWakeReply(db, old.receipt), /inactive/);
  assert.throws(() => d.dispatchNativeWake(db, "A", () => null), /occupied/);
  const b = d.dispatchNativeWake(db, "B", () => choice("move", 'return self.move("east");'), { lang: "js" });
  d.deliverNativeWakeReply(db, b);
  d.tick(db);
  d.tick(db);
  const unknown = d.dispatchNativeWake(db, "B", () => null);
  assert.equal(d.deliverNativeWakeReply(db, unknown).reason, "external_unknown");
  const { runtime, head } = d.inspectStore(db);
  assert.equal(runtime.wakes.get("A"), 0);
  assert.equal(runtime.state.bodies.get("B").x, 5);
  assert.deepEqual(head.nativeHistory.map(turn => turn.key.actorId), ["B"]);
  assert.equal(Object.keys(head.quarantine).length, 2);
  assert.equal(d.listMockAcceptances(db).length, 3);
});

test("pending proposal survives strong sensing and compiler refusal costs only time", t => {
  const scene = { ...config, items: ["stick", "fiber"].map(type => ({ id: type, type, holder: "A" })) };
  const db = open(t, fixture(scene));
  const code = [
    "v = self.sense()",
    "for it in v.self.items:",
    '    if it.kind == "stick":',
    "        s = it",
    '    if it.kind == "fiber":',
    "        f = it",
    'return v.self.workshop.propose([{"item": s, "qty": 1}, {"item": f, "qty": 1}], "bind", "harvest hook")',
  ].join("\n");
  const a = d.dispatchNativeWake(db, "A", () => choice("make", code));
  d.deliverNativeWakeReply(db, a);
  const b = d.dispatchNativeWake(db, "B", () => choice("pick", "return self.take(self.sense().nearby[0])"));
  d.deliverNativeWakeReply(db, b);
  const first = d.tick(db, { stimulus: { strength: 3, senseThreshold: 1, interruptThreshold: 3 } });
  assert.ok(first.sensedNow.some(edge => edge.actor === "A"));
  assert.equal(d.inspectStore(db).head.nativeHistory.length, 0);
  const refusal = d.dispatchCompiler(db, "A", () => '{"status":"reject"}');
  d.deliverCompilerReply(db, refusal, { verifyMockService: true });
  d.tick(db);
  const interim = d.inspectStore(db);
  assert.deepEqual(interim.head.nativeHistory.map(turn => turn.key.actorId), ["B"]);
  assert.equal(interim.runtime.state.bodies.get("A").lastResult.ok, false);
  d.tick(db);
  const { head, runtime } = d.inspectStore(db);
  const result = JSON.parse(head.nativeHistory[1].messages[2].content);
  assert.equal(result.completedTick, 3);
  assert.equal(result.value.ok, false);
  assert.equal(runtime.wakes.get("A"), 1);
  assert.equal(world.observe(runtime.state, "A").inventory.length, 2);
  assert.deepEqual(world.replay(scene, runtime.state.journal), runtime.state);
  const next = d.dispatchNativeWake(db, "A", () => choice("next", "return 0"));
  const messages = d.listMockAcceptances(db).at(-1).request.messages;
  assert.deepEqual(messages.map(m => m.role), ["user", "assistant", "tool", "user"]);
  assert.equal(messages[2].tool_call_id, "make");
  assert.equal(JSON.parse(messages[3].content).sensed.length, 1);
  assert.equal(d.deliverNativeWakeReply(db, next).accepted, true);
});

for (const [count, tail] of [[24, "return s"], [22, "self.wait()"], [21, "return s"]]) {
  test("oversized " + count + " " + tail + " faults once across process exit while B moves and eats", t => {
    const file = fixture();
    const code = ['s = "x"', "i = 0", "while i < " + count + ":", "    s = s + s", "    i = i + 1", tail].join("\n");
    const peer = 'picked = self.take(self.sense().nearby[0])\nself.eat(picked)\nreturn self.move("east")';
    cut(file, `
      for (const [actor, program] of ${JSON.stringify([["A", code], ["B", peer]])}) {
        const rec = d.dispatchNativeWake(db, actor, () => choice(actor, program));
        if (!d.deliverNativeWakeReply(db, rec).accepted) process.exit(1);
      }
      d.tick(db);
      exit();
    `);
    const db = open(t, file);
    const first = d.inspectStore(db);
    assert.equal(first.runtime.state.tick, 1);
    assert.equal(first.runtime.procs.get("A").status, "fault");
    assert.equal(first.runtime.returns.has("A"), false);
    assert.equal(first.runtime.actions.get("A"), tail === "self.wait()" ? 1 : 0);
    assert.equal(first.head.wakes.A.vmError, "runtime_checkpoint_capacity");
    assert.equal(first.runtime.state.bodies.get("B").lastResult.op, "harvest");
    assert.deepEqual(d.recover(db).quarantined, []);
    d.tick(db);
    const meal = d.inspectStore(db).runtime.state.bodies.get("B").lastResult;
    assert.equal(meal.op, "eat");
    assert.equal(meal.ok, true);
    d.tick(db);
    d.tick(db);
    const { head, runtime } = d.inspectStore(db);
    assert.equal(runtime.state.bodies.get("B").x, 5);
    assert.equal(runtime.wakes.get("A"), 1);
    assert.equal(runtime.actions.get("B"), 3);
    assert.deepEqual(head.nativeHistory.map(turn => turn.key.actorId), ["A", "B"]);
    const tool = head.nativeHistory[0].messages[2];
    assert.equal(tool.tool_call_id, "A");
    const result = JSON.parse(tool.content);
    assert.equal(result.status, "fault");
    assert.equal(result.completedTick, 1);
    assert.ok(!("value" in result));
    assert.equal(d.listMockAcceptances(db).length, 2);
    assert.deepEqual(world.replay(config, runtime.state.journal), runtime.state);
  });
}
