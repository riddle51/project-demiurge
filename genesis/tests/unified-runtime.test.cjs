// Offline candidate only. See reports/genesis-unified-runtime.md for provenance and limits.
"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const world = require("../creature-world.cjs");
const logos = require("../creature-logos.cjs");

// multicreature-continuous/world.cjs config(), with manufacturing and held materials.
function scene(makers) {
  return {
    map: Array(7).fill("......."), visibility: 2, initialConflictOffset: 0,
    bodies: [[2, 2], [4, 2], [3, 3]].map(([x, z], i) => ({ id: "ABC"[i], x, z, S: 80, E: 40 })),
    bushes: [[3, 2], [2, 3], [4, 3]].map(([x, z], i) => ({ id: "plant" + i, x, z, berries: 1 })),
    manufacturing: true,
    items: makers.flatMap(holder => ["stick", "fiber"].map(type => ({ id: holder + type, holder, type }))),
  };
}

const hook = `v = self.sense()
for it in v.self.items:
    if it.kind == "stick":
        s = it
    if it.kind == "fiber":
        f = it
return v.self.workshop.propose([{"item": s, "qty": 1}, {"item": f, "qty": 1}], "bind", "harvest hook")`;
const harvest = `for o in self.sense().nearby:
    if o.kind == "bush" and o.dx == -1 and o.dz == 0:
        return self.take(o)`;
const eat = `for it in self.sense().self.items:
    if it.kind == "berry":
        return self.eat(it)`;

function accept({ inputs }, { duration = 3 } = {}) {
  return JSON.stringify({ status: "accept", artifact: {
    id: "harvest_hook", inputs, steps: ["bind"], duration,
    output: { type: "harvest_hook", method: "reap", target: "bush", reach: 2, maxUses: null },
  } });
}

// Only schedule mock responses here. stepRuntime owns the VM and delivery.
function fixture(config = scene(["A"])) {
  const runtime = logos.createCreatureRuntime(config);
  const { state, spawns } = runtime;
  const sent = [];
  function submitCompiler(request, ticket) {
    sent.push({ request, ticket });
  }
  function tick(programs = {}, options = {}) {
    logos.stepRuntime(runtime, id => programs[id] ? { source: programs[id] } : null,
      { submitCompiler, ...options });
  }
  function replay() {
    assert.deepEqual(world.replay(config, JSON.parse(JSON.stringify(state.journal))), state);
  }
  const view = id => logos.projectView(world.observe(state, id), spawns.get(id));
  return { runtime, state, view, tick, replay, sent, a: state.bodies.get("A") };
}

function noCraft(f) {
  assert.equal(f.state.recipes.size, 0);
  assert.equal(f.state.stats.craftsCompleted, 0);
  assert.equal([...f.state.items.values()].filter(it => it.tool || it.loc.kind === "crafted_into").length, 0);
}

for (const [delay, duration, due] of [[0, 3, 3], [1, 3, 3], [4, 3, 4], [2, 5, 5]]) {
  test(`delay ${delay}, duration ${duration}, one settlement at ${due}`, () => {
    const f = fixture();
    const inbox = [];
    let calls = 0, reply;
    function submitCompiler(request, ticket) {
      calls++;
      const raw = accept(request, { duration });
      reply = { ...ticket, raw };
      if (!delay) return raw;
      if (delay === 1) inbox.push(reply);
    }
    for (let t = 0; t < due; t++) {
      if (delay > 1 && t + 1 === delay) inbox.push(reply, reply);
      f.tick(t === 0 ? { A: hook } : t === 1 ? { B: harvest } : {}, { submitCompiler, compilerReplies: inbox });
      inbox.length = 0;
      if (f.state.tick < due) {
        noCraft(f);
        assert(!world.isReady(f.state, "A"));
        assert.equal(f.a.job.startedAt, 0);
        assert.equal(f.runtime.procs.get("A").status, "awaiting_settlement");
      }
      if (t === 1) {
        const peer = f.state.bodies.get("B").lastResult;
        assert(peer.ok && peer.op === "harvest");
      }
    }
    assert.equal(f.a.lastResult.tick, due);
    assert.equal(f.a.lastResult.type, "harvest_hook");
    assert.equal(f.a.energyLedger.spent, f.state.sliceCost);
    assert.equal(f.runtime.procs.get("A").status, "ready");
    f.tick({}, { compilerReplies: [reply] });
    assert.equal(f.runtime.returns.get("A").tick, due);
    assert.equal(f.runtime.actions.get("A"), 1);
    assert.equal(f.state.stats.craftsCompleted, 1);
    assert.equal(f.state.recipes.size, 1);
    assert.equal([...f.state.items.values()].filter(it => it.tool).length, 1);
    for (const type of ["stick", "fiber"]) assert.equal(f.state.items.get("A" + type).loc.kind, "crafted_into");
    assert.equal(f.state.journal.flatMap(e => e.compilerReplies || []).length, delay ? 1 : 0);
    f.replay();
    assert.equal(calls, 1);
  });
}

for (const [reason, delay, response] of [
  ["provider_rejected", 4, () => ({ raw: '{"status":"reject"}' })],
  ["invalid_reply", 2, () => ({ raw: "bad" })],
  ["illegal_method", 4, r => ({ raw: accept(r).replace("bind", "forge") })],
  ["illegal_function", 4, r => ({ raw: accept(r).replace("reap", "spawn") })],
  ["compiler_error", 4, () => ({ error: true })],
  ["compiler_error", 0, () => { throw new Error("mock"); }],
  ["invalid_material_inputs", 0, null],
]) {
  test(`${reason} at delay ${delay} only pays ordinary time and energy`, () => {
    const f = fixture();
    const items = structuredClone(f.state.items);
    const program = response ? hook : hook.replace('{"item": f, "qty": 1}', '{"item": f, "qty": 2}');
    f.tick({ A: program }, delay || !response ? {} : { submitCompiler: response });
    const due = Math.max(delay, f.state.manufacturing.proposeDuration);
    while (f.state.tick < due) {
      assert(!world.isReady(f.state, "A"));
      let compilerReplies = [];
      if (f.state.tick + 1 === delay) {
        const { request, ticket } = f.sent[0];
        compilerReplies = [{ ...ticket, ...response(request) }, { ...ticket, raw: accept(request) }];
      }
      f.tick({}, { compilerReplies });
    }
    assert(world.isReady(f.state, "A"));
    assert.equal(f.sent.length, delay ? 1 : 0);
    assert.equal(f.a.energyLedger.spent, f.state.sliceCost);
    f.tick();
    assert.deepEqual(JSON.parse(JSON.stringify(f.runtime.returns.get("A"))),
      { op: "propose", ok: false, reason, tick: due });
    assert.equal(f.state.stats.craftsFailed, 1);
    assert.deepEqual(f.state.items, items);
    noCraft(f);
    f.replay();
  });
}

function accepted({ request, ticket }) {
  return { ...ticket, raw: accept(request) };
}

for (const reason of ["inaccessible", "unauthorized"]) {
  test(`pinned proposal rechecks ${reason} at late settlement`, () => {
    const f = fixture(scene(["A", "C"]));
    f.tick({ A: hook });
    const interventions = reason === "unauthorized" ? [{ kind: "revoke_grant", actor: "A", grant: "make" }] : [
      { kind: "transfer_item", itemId: "Afiber", toBody: "B" },
      { kind: "transfer_item", itemId: "Cfiber", toBody: "A" },
    ];
    f.tick({}, { interventions });
    const items = structuredClone(f.state.items);
    f.tick();
    f.tick({}, { compilerReplies: [accepted(f.sent[0])] });
    assert.equal(f.a.lastResult.reason, reason);
    assert.equal(f.state.stats.craftsInterrupted, 1);
    assert.deepEqual(f.state.items, items);
    noCraft(f);
    f.replay();
  });
}

test("death before admission drops inventory and makes late results inert", () => {
  const config = scene(["A"]);
  config.bodies[0].S = 15;
  const f = fixture(config);
  f.tick({ A: hook });
  f.tick();
  assert(f.a.alive);
  const reply = accepted(f.sent[0]);
  f.tick({}, { compilerReplies: [reply] });
  f.tick({}, { compilerReplies: [reply] });
  assert(!f.a.alive);
  assert.equal(f.a.job, null);
  assert.equal(f.state.items.get("Afiber").loc.kind, "ground");
  assert(!f.state.journal.some(e => e.compilerReplies));
  noCraft(f);
  f.replay();
});

test("simultaneous compiler results share one rule, receipts stay local", () => {
  const f = fixture(scene(["A", "C"]));
  f.tick({ A: hook, C: hook });
  f.tick({}, { compilerReplies: f.sent.map(accepted).reverse() });
  f.tick();
  f.tick();
  assert.equal(f.sent.length, 2);
  assert.equal(f.state.recipes.size, 1);
  assert.equal(f.state.stats.recipesReused, 1);
  assert.equal(f.state.stats.craftsCompleted, 2);
  const ref = f.runtime.returns.get("A").recipe.ref;
  assert.equal(f.runtime.returns.get("C").recipe.ref, ref);
  assert(!JSON.stringify(f.view("B")).includes(ref));
  f.replay();
});

test("pending VM checkpoint resumes once with the original ticket", () => {
  const f = fixture();
  f.tick({ A: hook });
  const restored = logos.loadRuntimeCheckpoint(logos.saveRuntimeCheckpoint(f.runtime));
  const reply = accepted(f.sent[0]);
  let resubmissions = 0;
  const never = () => { resubmissions++; };
  for (const replies of [[{ ...reply, startedAt: 1 }], [], [reply], [reply]]) {
    logos.stepRuntime(restored, () => null, { submitCompiler: never, compilerReplies: replies });
  }
  assert.equal(resubmissions, 0);
  assert.equal(restored.returns.get("A").tick, 4);
  assert.equal(restored.state.stats.craftsCompleted, 1);
  assert.deepEqual(world.replay(scene(["A"]), restored.state.journal), restored.state);
});

test("immediate admission matches default stepRuntime through physical completion", () => {
  const f = fixture();
  const reference = logos.createCreatureRuntime(scene(["A"]));
  for (let i = 0; i < 3; i++) {
    f.tick({ A: hook }, { submitCompiler: accept });
    logos.stepRuntime(reference, id => ({ source: id === "A" ? hook : "self.wait()" }), { compile: accept });
    assert.deepEqual(f.state, reference.state);
  }
});

// The passive stimulus mock covers only outstanding cognition.
function cognition({ state, view }) {
  const pending = new Map(), epochs = new Map(), events = new Map();
  function wake(id) {
    assert(!pending.has(id) && world.isReady(state, id));
    const epoch = (epochs.get(id) || 0) + 1;
    epochs.set(id, epoch);
    const payload = { view: view(id), events: events.get(id) || [] };
    const ticket = world.deepFreeze({ id, epoch, payload });
    pending.set(id, { ticket });
    events.delete(id);
    return ticket;
  }

  function receive(ticket, reply) {
    const slot = pending.get(ticket.id);
    if (!slot || slot.ticket !== ticket || Object.hasOwn(slot, "reply")) return false;
    slot.reply = reply;
    return true;
  }

  // Fixture strengths only. Observe the same east bush in two local projections.
  function sense(before, strength) {
    const after = view("A");
    const old = before.nearby.find(o => o.kind === "bush" && o.dx === 1 && o.dz === 0);
    const bush = after.nearby.find(o => o.ref === old?.ref && o.kind === "bush");
    if (!bush || bush.count === old.count || strength < 1) return;
    const queue = events.get("A") || [];
    events.set("A", [...queue, { tick: after.tick, ref: bush.ref, count: bush.count }]);
    const slot = pending.get("A");
    if (strength >= 3 && slot && !Object.hasOwn(slot, "reply")) {
      pending.delete("A");
    }
  }

  function take(id) {
    const slot = pending.get(id);
    if (!slot?.reply) return;
    pending.delete(id);
    return slot.reply;
  }
  return { wake, receive, sense, take };
}

for (const strength of [1, 3]) {
  test(`local east bush edge strength ${strength} while A awaits Wake`, () => {
    const f = fixture();
    const c = cognition(f);
    const first = c.wake("A");
    f.tick({ B: harvest });
    c.sense(first.payload.view, strength);
    if (strength === 1) {
      assert(c.receive(first, hook));
      f.tick({ A: c.take("A") }, { submitCompiler: accept });
      f.tick();
      f.tick();
      f.tick();
      assert.equal(f.runtime.returns.get("A").kind, "harvest_hook");
    }
    const next = c.wake("A");
    assert.equal(next.epoch, 2);
    assert(!c.receive(first, hook));
    assert.deepEqual(next.payload.events, [{ tick: 1, ref: "b-1", count: 0 }]);
    f.tick();
    f.tick({ B: eat });
    assert(f.state.bodies.get("B").lastResult.ok);
    assert.equal(f.state.bodies.get("B").lastResult.op, "eat");
    assert(c.receive(next, "return self.wait()"));
    f.tick({ A: c.take("A") });
    f.tick();
    assert.equal(f.runtime.returns.get("A").op, "wait");
    assert.equal(c.wake("A").payload.events.length, 0);
    if (strength === 3) noCraft(f);
    f.replay();
  });
}

test("a prior verdict cannot settle a later proposal from the same maker", () => {
  const f = fixture();
  f.tick({ A: hook });
  const first = f.sent[0].ticket;
  f.tick({}, { compilerReplies: [{ ...first, raw: '{"status":"reject"}' }] });
  f.tick();
  f.tick({ A: hook });
  const second = accepted(f.sent[1]);
  assert.equal(second.startedAt, 3);
  f.tick({}, { compilerReplies: [accepted(f.sent[0])] });
  assert.equal(f.a.job.kind, "compiling");
  f.tick({}, { compilerReplies: [second] });
  assert.equal(f.a.lastResult.tick, 6);
  assert.equal(f.state.stats.craftsCompleted, 1);
  f.replay();
  const journal = structuredClone(f.state.journal);
  journal[5].compilerReplies[0].decision.candidate.duration = 0;
  assert.throws(() => world.replay(scene(["A"]), journal), /Invalid recorded compiler candidate/);
});

test("an absent ingredient fails before submission and uses the normal cooldown", () => {
  const config = scene(["A"]);
  config.items.pop();
  const f = fixture(config);
  const initial = structuredClone(f.state.items);
  f.tick({ A: hook.replace('{"item": f, "qty": 1}', '{"item": "it-99", "qty": 1}') });
  assert(!world.isReady(f.state, "A"));
  f.tick();
  assert.equal(f.a.lastResult.reason, "missing_materials");
  assert.equal(f.a.lastResult.tick, 2);
  assert.equal(f.sent.length, 0);
  assert.deepEqual(f.state.items, initial);
  noCraft(f);
  f.replay();
});
