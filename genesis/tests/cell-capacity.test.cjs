"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const w = require("../creature-world.cjs");
const d = require("../creature-dispatcher.cjs");

const cell = { x: 2, z: 1 };
const study = { version: "slots-v1", piles: [cell] };
const ordinary = { ...study, piles: [] };
const A = { id: "A", x: 1, z: 1 };
const B = { id: "B", x: 3, z: 1 };
const scene = {
  map: [".....", ".....", "....."], manufacturing: true, bodies: [A, B],
  cellCapacityStudy: study, visibility: 2, initialConflictOffset: 0,
};
const item = (id, at = cell) => ({ id, type: "stone", ...at });
const four = ["a","b","c","d"].map(id => item(id));
const add = (id, at) => ({ kind: "add_item", ...item(id, at) });
const intervene = (s, ...interventions) => w.stepTick(s, {}, { interventions });
function unchanged(s, run, reason) {
  const saved = w.saveCheckpoint(s);
  assert.throws(run, reason);
  assert.equal(w.saveCheckpoint(s), saved);
}
function checkHistory(s) {
  const saved = w.saveCheckpoint(s);
  assert.equal(w.saveCheckpoint(w.loadCheckpoint(saved)), saved);
  assert.equal(w.saveCheckpoint(w.replay(s.config, s.journal)), saved);
}

test("initial capacity, passability, unique fixtures and unmodified legacy history", () => {
  const old = { ...scene, items: [...four, { ...item("e"), qty: 64 }] };
  delete old.cellCapacityStudy;
  const legacy = w.createWorld(old);
  w.stepTick(legacy);
  checkHistory(legacy);
  assert.equal(legacy.items.get("e").qty, 64);
  assert.throws(() => w.createWorld({ ...scene, items: four.slice(0,2), cellCapacityStudy: ordinary }), /full/);
  assert.throws(() => w.createWorld({ ...scene, items: [...four, item("e")] }), /full/);
  for (const piles of [[cell,cell], [{x:-1,z:0}], [{x:1,z:0.5}]]) {
    assert.throws(() => w.createWorld({ ...scene, cellCapacityStudy: { ...study, piles } }), /Invalid storage/);
  }
  assert.throws(() => w.createWorld({ ...scene, map: [".....","..w..","....."] }), /Invalid storage/);
  assert.notEqual(w.fingerprint(w.createWorld(scene)), w.fingerprint(w.createWorld({ ...scene, cellCapacityStudy: ordinary })));
});

test("drop and add reject before settlement, even if a pickup would free space", () => {
  const s = w.createWorld({ ...scene, items: [item("held",{holder:"A"}),item("floor",{x:1,z:1})] });
  const drop = { kind:"drop_item", itemId:"held" };
  unchanged(s, () => w.stepTick(s,{ A:()=>({op:"pickup",dir:"here"}) },{interventions:[drop]}), /full/);
  unchanged(s, () => intervene(s,add("extra",{x:1,z:1})), /full/);
  intervene(s,{kind:"transfer_item",itemId:"floor",toBody:"B"},drop);
  assert.equal(s.items.get("floor").loc.id,"B");
  assert.deepEqual(s.items.get("held").loc,{kind:"ground",x:1,z:1});
  unchanged(s, () => intervene(s,add("e"),add("f"),add("g"),add("h"),add("i")), /full/);
  checkHistory(s);
});

test("local refs distinguish four, direction stays ambiguous, one winner frees one slot", () => {
  const s = w.createWorld({ ...scene, items: four });
  const view = w.observe(s,"A");
  assert.equal(new Set(view.items.map(i=>i.ref)).size,4);
  w.stepTick(s,{ A:()=>({op:"pickup",dir:"east"}) });
  assert.equal(s.bodies.get("A").lastResult.reason,"ambiguous");
  const pick = obs => ({op:"pickup",itemRef:obs.items[0].ref});
  w.stepTick(s,{ A:pick,B:pick });
  assert.equal(s.stats.pickupConflicts,1);
  assert.equal([...s.items.values()].filter(i=>i.loc.kind==="body").length,1);
  intervene(s,add("fifth"));
  unchanged(s,()=>intervene(s,add("sixth")),/full/);
  assert.equal(s.ledger.exogenousAddedUnits.get("stone"),1);
  assert.equal(s.items.size,5);
  checkHistory(s);
});

test("death fits or stops at an unresolved boundary, including a sealed map", () => {
  const config = { ...scene, bodies:[{...A,x:0,z:0,S:11}], map:["."], cellCapacityStudy:ordinary,
    items:[item("held",{holder:"A"})] };
  const s = w.createWorld(config);
  w.stepTick(s);
  assert.equal(s.items.get("held").loc.kind,"ground");
  checkHistory(s);
  for (const extra of [item("floor",{x:0,z:0}),item("other",{holder:"A"})]) {
    const blocked = w.createWorld({...config, items:[...config.items,extra]});
    unchanged(blocked,()=>w.stepTick(blocked),/death overflow/);
  }
  const pile = { ...scene, bodies: [{ ...A, ...cell, S: 11 }],
    items: four.map(i => ({ id: i.id, type: i.type, holder: "A", qty: 64 })) };
  const fit = w.createWorld(pile);
  w.stepTick(fit);
  assert.equal([...fit.items.values()].filter(i => i.loc.kind === "ground").length, 4);
  checkHistory(fit);
  const tight = w.createWorld({ ...pile, items: [...pile.items, item("existing")] });
  unchanged(tight, () => w.stepTick(tight), /death overflow/);
  const q = w.createWorld({...scene,items:[{...item("raw",{holder:"A"}),qty:64}]});
  intervene(q,{kind:"drop_item",itemId:"raw"});
  assert.equal(q.items.get("raw").qty,64);
  checkHistory(q);
});

test("durable native run: two local take calls contend, full rejection survives reopen", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"cell-study-"));
  const file = path.join(dir,"scene.db");

  d.initStore(file,{...scene,items:four});
  let db = d.openStore(file);
  t.after(() => { db.close(); fs.rmSync(dir, { recursive:true, force:true }); });
  for (const id of ["A","B"]) {
    const choice = {finish_reason:"tool_calls",message:{role:"assistant",content:null,
      tool_calls:[{id:"call-"+id,type:"function",function:{name:"run",
        arguments:JSON.stringify({code:"return self.take(self.sense().nearby[0])"})}}]}};
    d.deliverNativeWakeReply(db,d.dispatchNativeWake(db,id,()=>choice));
  }
  d.tick(db);
  const s = d.inspectStore(db).runtime.state;
  assert.equal(s.stats.pickupConflicts,1);
  assert.equal(w.observe(s,"A").items.length,3);
  d.tick(db,{interventions:[add("e")]});
  const head = d.inspectStore(db).head;
  assert.throws(()=>d.tick(db,{interventions:[add("f")]}),/full/);
  db.close();
  db = d.openStore(file);
  assert.deepEqual(d.inspectStore(db).head,head);
  assert.deepEqual(d.recover(db).quarantined,[]);
  const restored = d.inspectStore(db).runtime.state;
  assert.equal(w.observe(restored,"A").items.length,4);
  assert.equal(restored.items.size,5);
  assert.throws(()=>d.tick(db,{interventions:[add("f")]}),/full/);
});

test("four inventory IDs, no implicit merging or remote pickup, move leaves ground intact", () => {
  const bag = four.map(i => ({ id: i.id, type: i.type, holder: "A", qty: 64 }));
  const s = w.createWorld({ ...scene, items: [...bag, { ...item("more"), qty: 2 }] });
  const take = obs => ({ op: "pickup", itemRef: obs.items[0].ref });
  w.stepTick(s, { A: take });
  assert.equal(s.bodies.get("A").lastResult.reason, "capacity");
  unchanged(s, () => intervene(s, add("extra", { holder: "A" })), /No inventory slot/);
  unchanged(s, () => intervene(s, { kind: "transfer_item", itemId: "more", toBody: "A" }), /No inventory slot/);
  assert.equal(w.inventoryOf(s,"A").length, 4);
  assert.equal(s.ledger.initialNonBerryUnits.get("stone"), 258);
  w.stepTick(s, { A: () => ({ op: "move", dir: "east" }) });
  assert.equal(s.bodies.get("A").x, 2);
  assert.deepEqual(s.items.get("more").loc, { kind: "ground", ...cell });
  checkHistory(s);
  const far = w.createWorld({ ...scene, items: [item("far", { x: 3, z: 1 })] });
  w.stepTick(far, { A: take });
  assert.equal(far.bodies.get("A").lastResult.reason, "inaccessible");
  assert.throws(() => w.createWorld({ ...scene, bodies: [{ ...A, capacity: 5 }] }), /four inventory/);
  assert.throws(() => w.createWorld({ ...scene, items: [{ ...item("x"), qty: 65 }] }), /Invalid item qty/);
  assert.throws(() => w.createWorld({ ...scene, items: [{ ...item("x"), type: "berry", qty: 2 }] }), /Non-stackable/);
});

test("partial consumption preserves pinned IDs, independent tool and cost schedule", () => {
  const config = { ...scene, items: [
    { id: "stick", type: "stick", holder: "A", qty: 64 },
    { id: "fiber", type: "fiber", holder: "A", qty: 2 },
  ], manufacturing: { enabled: true, proposeDuration: 2, craftDuration: 2 } };
  const compile = () => JSON.stringify({ status: "accept", artifact: {
    id: "harvest_hook", inputs: [{ type: "fiber", qty: 1 }, { type: "stick", qty: 1 }],
    steps: ["bind"], duration: 2,
    output: { type: "harvest_hook", method: "reap", target: "bush", reach: 2, maxUses: 4 },
  } });
  const propose = obs => ({ op: "invoke", carrier: "self:workshop", method: "propose",
    args: [obs.inventory.map(it => ({ item: it.ref, qty: 1 })), "Tie fiber to stick", "Reach berries"] });
  function craft(cfg) {
    const s = w.createWorld(cfg);
    w.stepTick(s, { A: propose }, { compile });
    w.stepTick(s);
    return s;
  }
  const s = craft(config);
  const control = craft({ ...config, cellCapacityStudy: undefined });
  assert.deepEqual(s.bodies, control.bodies);
  assert.deepEqual(s.items, control.items);
  assert.deepEqual(s.ledger, control.ledger);
  assert.equal(s.items.get("stick").qty, 63);
  assert.equal(s.items.get("fiber").qty, 1);
  const tool = w.inventoryOf(s,"A").find(i => i.tool);
  for (const version of ["slots-v2", "slots-v3"]) {
    const withConflict = craft({ ...config, cellCapacityStudy: { version, piles: [] },
      items: [...config.items, item("wtool-0001"), item("wtool-0002", { holder: "B" })] });
    assert.equal(withConflict.items.get("wtool-0001").type, "stone");
    assert.equal(withConflict.items.get("wtool-0002").type, "stone");
    assert.deepEqual(withConflict.items.get("wtool-0003").craftedFrom, tool.craftedFrom);
    assert.equal(withConflict.items.get("stick").qty, 63);
    assert.equal(withConflict.items.get("fiber").qty, 1);
    checkHistory(withConflict);
  }
  const remains = craft({ ...config, cellCapacityStudy: { version: "slots-v2", piles: [] } });
  while (remains.bodies.get("A").alive && remains.tick < 20) w.stepTick(remains);
  assert.deepEqual(remains.items.get(tool.id).loc, { kind: "corpse", id: "A" });
  assert.deepEqual(remains.items.get(tool.id).craftedFrom, tool.craftedFrom);
  assert.deepEqual(remains.items.get(tool.id).tool, tool.tool);
  checkHistory(remains);
  assert.equal(tool.qty, 1);
  assert.deepEqual(tool.craftedFrom.map(p => p.itemId).sort(), ["fiber", "stick"]);
  intervene(s, { kind: "drop_item", itemId: tool.id });
  unchanged(s, () => intervene(s, { kind: "drop_item", itemId: "stick" }), /full/);
  checkHistory(s);
});

test("a valid digest cannot bypass capacity checks at checkpoint restore", () => {
  const { payload } = JSON.parse(w.saveCheckpoint(w.createWorld({ ...scene, items: four })));
  payload.config.cellCapacityStudy = ordinary;
  const digest = w.sha256Hex(w.canonicalJson(payload));
  assert.throws(() => w.loadCheckpoint(JSON.stringify({ payload, digest })), /Ground cell full/);
});

const v2 = { ...scene, cellCapacityStudy: { version: "slots-v2", piles: [] } };
const deadSoon = { id: "D", ...cell, S: 11 };
const pack = four.map(({ id, type }) => ({ id, type, holder: "D", qty: 64 }));
const containedPick = obs => ({ op: "pickup", itemRef: obs.items.find(i => i.contained).ref });

test("v2 retains four slots, displaces once, gates contact and arbitrates one item", () => {
  const s = w.createWorld({ ...v2, bodies: [A, B, deadSoon, { id: "F", x: 0, z: 1 }],
    items: [...pack, item("floor")] });
  w.stepTick(s);
  assert.deepEqual(s.items.get("floor").loc, { kind: "ground", x: 2, z: 0 });
  assert.equal(s.events.filter(e => e.kind === "displaced").length, 1);
  assert.equal(w.observe(s, "F").items.length, 0);
  assert.ok(w.observe(s, "F").others.some(o => o.corpse));
  const view = require("../creature-logos.cjs").projectView(w.observe(s,"A"), A);
  assert.equal(view.nearby.filter(o => o.contained && o.qty === 64).length, 4);
  assert.equal(view.nearby.filter(o => o.kind === "corpse").length, 1);
  w.stepTick(s, { A: containedPick, B: containedPick });
  assert.equal(s.stats.pickupConflicts, 1);
  assert.equal([...s.items.values()].filter(i => i.loc.kind === "corpse").length, 3);
  assert.equal(s.ledger.initialNonBerryUnits.get("stone"), 257);
  w.stepTick(s, { A: () => ({ op: "move", dir: "east" }) });
  assert.equal(s.bodies.get("A").x, 1);
  checkHistory(s);
});

test("v2 sealed cell keeps old slots and refuses new placements without stopping time", () => {
  const s = w.createWorld({ ...v2, map: ["."], bodies: [{ ...deadSoon, x: 0, z: 0 }],
    items: [...pack, item("floor", { x: 0, z: 0 })] });
  w.stepTick(s);
  intervene(s, add("extra", { x: 0, z: 0 }));
  assert.equal(s.tick, 2);
  assert.equal(s.items.size, 5);
  assert.equal(s.events.filter(e => e.kind === "crowding_blocked").length, 1);
  assert.equal(s.events.at(-1).kind, "placement_refused");
  assert.deepEqual(s.items.get("floor").loc, { kind: "ground", x: 0, z: 0 });
  for (const it of pack) assert.deepEqual(s.items.get(it.id).loc, { kind: "corpse", id: "D" });
  checkHistory(s);
});

test("v2 simultaneous deaths share one legal exit, peer movement commits, no chain", () => {
  const s = w.createWorld({ ...v2, map: ["...ww.."], bodies: [
    { id: "R", x: 2, z: 0, S: 11 }, { id: "L", x: 0, z: 0, S: 11 }, { id: "A", x: 5, z: 0 }],
    items: [item("right", { x: 2, z: 0 }), item("left", { x: 0, z: 0 })] });
  w.stepTick(s, { A: () => ({ op: "move", dir: "east" }) });
  assert.equal(s.bodies.get("A").x, 6);
  assert.equal(s.items.get("left").loc.x, 1);
  assert.equal(s.items.get("right").loc.x, 2);
  assert.equal(s.events.filter(e => e.kind === "crowding_blocked").length, 1);
  checkHistory(s);
});

test("v2 pile ejects four single steps, same-tick revocation and stale refs deny access", () => {
  const s = w.createWorld({ ...v2, cellCapacityStudy: { ...v2.cellCapacityStudy, piles: [cell] },
    bodies: [A, B, deadSoon], items: [...four, item("inside", { holder: "D" })] });
  w.stepTick(s);
  assert.equal(new Set(four.map(i => JSON.stringify(s.items.get(i.id).loc))).size, 4);
  const bPick = containedPick(w.observe(s, "B"));
  w.stepTick(s, { A: containedPick, B: () => ({ op: "move", dir: "east" }) },
    { interventions: [{ kind: "revoke_grant", actor: "A", grant: "pickup" }] });
  assert.equal(s.bodies.get("A").lastResult.reason, "unauthorized");
  assert.equal(w.observe(s, "A").items.some(i => i.contained), false);
  w.stepTick(s, { B: () => bPick });
  assert.equal(s.bodies.get("B").lastResult.reason, "inaccessible");
  assert.equal(s.items.get("inside").loc.kind, "corpse");
  checkHistory(s);
});

test("v2 durable native self.take retrieves a contained item after recovery", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "corpse-study-"));
  const file = path.join(dir, "scene.db");
  d.initStore(file, { ...v2, bodies: [A, deadSoon], items: [item("inside", { holder: "D" })] });
  let db = d.openStore(file);
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  d.tick(db);
  db.close();
  db = d.openStore(file);
  assert.deepEqual(d.recover(db).quarantined, []);
  const code = 'for it in self.sense().nearby:\n    if it.kind == "stone":\n        return self.take(it)';
  const choice = { finish_reason: "tool_calls", message: { role: "assistant", content: null,
    tool_calls: [{ id: "loot", type: "function", function: { name: "run", arguments: JSON.stringify({ code }) } }] } };
  d.deliverNativeWakeReply(db, d.dispatchNativeWake(db, "A", () => choice));
  d.tick(db);
  assert.deepEqual(d.inspectStore(db).runtime.state.items.get("inside").loc, { kind: "body", id: "A" });
});

test("v2 ordinary placement refuses locally while other intents and interventions commit", () => {
  const s = w.createWorld({ ...v2, items: [item("floor", { x: 1, z: 1 }),
    ...four.map(i => item(i.id, { holder: "A" }))] });
  w.stepTick(s, { B: () => ({ op: "move", dir: "east" }) }, { interventions: [
    { kind: "drop_item", itemId: "a" }, add("e", { holder: "A" }),
    { kind: "transfer_item", itemId: "floor", toBody: "A" }, add("f"), add("g"),
  ] });
  assert.equal(s.bodies.get("B").x, 4);
  assert.equal(s.events.filter(e => e.kind === "placement_refused").length, 4);
  assert.equal(s.items.get("a").loc.id, "A");
  assert.equal(s.items.get("floor").loc.kind, "ground");
  assert.equal(s.items.size, 6);
  assert.equal(s.ledger.exogenousAddedUnits.get("stone"), 1);
  checkHistory(s);
});

const v3 = { ...v2, cellCapacityStudy: { version: "slots-v3", piles: [] } };
const lineItem = x => ({ ...item("line-" + x, { x, z: 0 }), qty: x + 1 });
const source = { ...deadSoon, x: 0, z: 0 };
function displaced(s) {
  const moves = s.events.filter(e => e.kind === "displaced");
  assert.equal(new Set(moves.map(e => e.item)).size, moves.length);
  for (const { from, to } of moves) assert.equal(w.manhattan(from, to), 1);
  return moves;
}

test("v3 chooses adjacent empty ground before an earlier chain or partial pile", () => {
  const s = w.createWorld({ ...v3, map: Array(5).fill("....."), bodies: [{ ...deadSoon, z: 2 }],
    cellCapacityStudy: { version: "slots-v3", piles: [{ x: 2, z: 3 }] },
    items: [item("original", { x: 2, z: 2 }), item("north"), item("south", { x: 2, z: 3 })] });
  w.stepTick(s);
  assert.deepEqual(displaced(s).map(e => e.to), [[3, 2]]);
  assert.equal(s.items.get("north").loc.z, 1);
  checkHistory(s);
});

test("v3 pushes tail first to the fourth cell, v2 retains single-step history", () => {
  const config = { ...v3, map: ["....."], bodies: [source], items: [0,1,2,3].map(lineItem) };
  const s = w.createWorld(config);
  w.stepTick(s);
  assert.deepEqual(displaced(s).map(e => e.item), ["line-3","line-2","line-1","line-0"]);
  for (const i of [0,1,2,3]) {
    const it = s.items.get("line-" + i);
    assert.equal(it.qty, i + 1);
    assert.equal(it.loc.x, i + 1);
  }
  checkHistory(s);
  const old = w.createWorld({ ...config, cellCapacityStudy: v2.cellCapacityStudy });
  w.stepTick(old);
  assert.equal(displaced(old).length, 0);
  checkHistory(old);
});

test("v3 two opposing chains compete for one vacancy and leave a peer free to act", () => {
  const s = w.createWorld({ ...v3, map: [".....w.."], bodies: [
    { ...source, id: "R", x: 4 }, source, { ...A, x: 6, z: 0 }],
    items: [0,1,3,4].map(lineItem) });
  w.stepTick(s, { A: () => ({ op: "move", dir: "east" }) });
  assert.equal(s.bodies.get("A").x, 7);
  assert.deepEqual(displaced(s).map(e => e.to), [[2,0],[1,0]]);
  assert.equal(s.events.filter(e => e.kind === "crowding_blocked").length, 1);
  assert.equal(s.items.get("line-4").loc.x, 4);
  checkHistory(s);
});

test("v3 a moved item cannot transmit another push even with a reachable second vacancy", () => {
  const s = w.createWorld({ ...v3, map: ["...."], bodies: [source],
    cellCapacityStudy: { version: "slots-v3", piles: [{ x: 0, z: 0 }] },
    items: [lineItem(0), item("second", { x: 0, z: 0 }), lineItem(1)] });
  w.stepTick(s);
  assert.equal(displaced(s).length, 2);
  assert.equal(s.items.get("second").loc.x, 0);
  assert.equal(s.events.at(-1).reason, "no_local_path");
  intervene(s, add("rejected", { x: 0, z: 0 }));
  assert.equal(s.items.has("rejected"), false);
  assert.equal(displaced(s).length, 2);
  checkHistory(s);
});

test("v3 stops before the fifth step, water, bushes, living carriers and full stores", () => {
  const fullStore = [0,1,2,3].map(i => item("stored-" + i, { x: 1, z: 0 }));
  for (const extra of [
    { map: ["......"], items: [0,1,2,3,4].map(lineItem) },
    { map: [".w."], items: [lineItem(0)] },
    { bushes: [{ id: "plant", x: 1, z: 0, berries: 1 }], items: [lineItem(0)] },
    { bodies: [source, { ...A, x: 1, z: 0 }], items: [lineItem(0), lineItem(1)] },
    { cellCapacityStudy: { version: "slots-v3", piles: [{ x: 1, z: 0 }] },
      items: [lineItem(0), ...fullStore] },
  ]) {
    const s = w.createWorld({ ...v3, map: ["..."], bodies: [source], ...extra });
    const before = structuredClone(s.items);
    w.stepTick(s);
    assert.deepEqual(s.items, before);
    assert.equal(s.events.at(-1).reason, "no_local_path");
    checkHistory(s);
  }
});

test("v3 saturated cyclic neighborhood terminates with bounded observation", () => {
  const items = Array.from({ length: 81 }, (_, i) => item("tile-" + i, { x: i % 9, z: Math.floor(i / 9) }));
  const s = w.createWorld({ ...v3, map: Array(9).fill("........."), bodies: [
    { ...deadSoon, x: 4, z: 4 }, { ...A, x: 5, z: 4 }], items: [...items, ...pack] });
  w.stepTick(s);
  assert.equal(s.items.size, 85);
  assert.equal(displaced(s).length, 0);
  assert.equal(s.events.filter(e => e.kind === "crowding_blocked").length, 1);
  checkHistory(s);
  // A caller-initiated observe allocates refs outside the tick journal.
  const replayed = w.replay(s.config, s.journal);
  const view = w.observe(s, "A");
  assert.equal(view.items.filter(i => i.dx === -1 && i.dz === 0).length, 5);
  assert.deepEqual(w.observe(replayed, "A"), view);
  assert.equal(w.saveCheckpoint(s), w.saveCheckpoint(replayed));
});

test("v3 durable tick persists a turning chain through reopen and recovery", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chain-study-"));
  const file = path.join(dir, "scene.db");
  d.initStore(file, { ...v3, map: ["..w", "w.."], bodies: [source, { ...B, x: 2 }],
    items: [lineItem(0), lineItem(1), item("corner", { x: 1, z: 1 })] });
  let db = d.openStore(file);
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  d.tick(db);
  const before = d.inspectStore(db).runtime.state;
  assert.deepEqual(displaced(before).map(e => e.to), [[2,1],[1,1],[1,0]]);
  db.close();
  db = d.openStore(file);
  assert.deepEqual(d.recover(db).quarantined, []);
  const after = d.inspectStore(db).runtime.state;
  assert.equal(w.saveCheckpoint(after), w.saveCheckpoint(before));
  d.tick(db);
  assert.equal(displaced(d.inspectStore(db).runtime.state).length, 3);
});

// Exhaust every single-source floor pattern on a 3x3 open map. The furthest
// vacancy is four steps away, so the distance oracle is independent of BFS.
test("v3 all 2304 small open-map placements use the nearest vacancy", () => {
  const loc = i => ({ x: i % 3, z: Math.floor(i / 3) });
  const cells = Array.from({ length: 9 }, (_, i) => i);
  const distance = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.z - b.z);
  for (const origin of cells) {
    for (let bits = 0; bits < 512; bits++) {
      const occupied = i => bits & (1 << i);
      if (!occupied(origin)) continue;
      const items = cells.filter(occupied).map(i => ({ ...item("i" + i, loc(i)), qty: i + 1 }));
      const s = w.createWorld({ ...v3, map: ["...", "...", "..."],
        bodies: [{ ...source, ...loc(origin) }], items });
      w.stepTick(s);
      const distances = cells.filter(i => !occupied(i)).map(i => distance(loc(i), loc(origin)));
      assert.equal(displaced(s).length, distances.length ? Math.min(...distances) : 0);
      for (const it of items) {
        const after = s.items.get(it.id);
        assert.equal(after.qty, it.qty);
        assert.ok(distance(after.loc, it) <= 1);
      }
    }
  }
});

test("v2/v3 harvest skips reserved IDs, including an ID added during collection", () => {
  for (const scene of [v2, v3]) {
    const config = { ...scene, bushes: [{ id: "b", ...cell, berries: 2 }],
      items: [item("wberry-0001", { holder: "A" })] };
    const s = w.createWorld(config);
    const take = () => ({ op: "harvest", dir: "east" });
    w.stepTick(s, { A: take, B: () => ({ op: "move", dir: "east" }) },
      { interventions: [add("wberry-0002", { x: 0, z: 0 })] });
    assert.equal(s.bodies.get("B").x, 4);
    assert.equal(s.items.get("wberry-0001").type, "stone");
    assert.equal(s.items.get("wberry-0002").type, "stone");
    assert.equal(s.items.get("wberry-0003").type, "berry");
    assert.equal(s.nextWorldItemSeq, 4);
    const restored = w.loadCheckpoint(w.saveCheckpoint(s));
    w.stepTick(restored, { A: take });
    assert.equal(restored.items.get("wberry-0004").loc.id, "A");
    checkHistory(restored);
    const old = w.createWorld({ ...config, cellCapacityStudy: ordinary });
    unchanged(old, () => w.stepTick(old, { A: take }), /Duplicate harvest ID/);
  }
});

test("v2/v3 invalid item metadata and destinations fail atomically before capacity refusals", () => {
  for (const scene of [v2, v3]) {
    const s = w.createWorld({ ...scene, items: [item("occupied")] });
    for (const bad of [
      { id: "x", ...cell }, { ...item("x"), type: "  " }, { ...item("x"), type: {} },
      item(""), item(1), item(null), { ...item("x"), qty: undefined }, { ...item("x"), holder: undefined }, { ...item("x"), qty: null }, { ...item("x"), qty: 0 },
      item("x", { x: 0 }), item("x", { x: 0.5, z: 0 }), item("x", { x: 999, z: 0 }),
      item("x", { holder: "missing" }), item("x", { holder: "" }), item("x", { ...cell, holder: "A" }),
    ]) {
      assert.throws(() => w.createWorld({ ...scene, items: [bad] }), /Invalid/);
      unchanged(s, () => intervene(s, add("first", { holder: "B" }), { kind: "add_item", ...bad }), /Invalid/);
    }
    unchanged(s, () => intervene(s, { kind: "add_item", type: "stone", ...cell }), /Invalid/);
    unchanged(s, () => intervene(s, { kind: "add_item", id: "x", type: "berry", ...cell }), /Invalid/);
    unchanged(s, () => intervene(s, { ...add("x"), unexpected: {} }), /Invalid/);
    const blocked = w.createWorld({ ...scene, map: ["w....", ".....", "....."],
      bushes: [{ id: "b", ...cell, berries: 1 }], bodies: [A, { ...B, S: 11 }] });
    w.stepTick(blocked);
    for (const target of [{ x: 0, z: 0 }, cell, { holder: "B" }]) {
      unchanged(blocked, () => intervene(blocked, add("x", target)), /Invalid/);
    }
    intervene(s, add("refused"), add("ok", { holder: "A" }));
    assert.equal(s.items.has("refused"), false);
    assert.equal(s.items.get("ok").loc.id, "A");
    checkHistory(s);
  }
});

test("v3 automatic initial IDs reserve later explicit IDs and reject invalid restored identity", () => {
  const s = w.createWorld({ ...v3, items: [{ type: "stick", holder: "A" }, item("witem-0001")] });
  assert.equal(s.items.get("witem-0002").type, "stick");
  checkHistory(s);
  for (const corrupt of [
    p => { delete p.items[0][1].type; },
    p => { p.items[0][1].id = "other"; },
    p => { p.items.push(p.items[0]); },
    p => { p.nextWorldItemSeq = Number.MAX_SAFE_INTEGER; },
  ]) {
    const { payload } = JSON.parse(w.saveCheckpoint(s));
    corrupt(payload);
    const digest = w.sha256Hex(w.canonicalJson(payload));
    assert.throws(() => w.loadCheckpoint(JSON.stringify({ payload, digest })), /Invalid|Duplicate/);
  }
});

test("v3 durable malformed batch leaves head untouched across reopen", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "invalid-item-"));
  const file = path.join(dir, "scene.db");
  d.initStore(file, v3);
  let db = d.openStore(file);
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const before = d.inspectStore(db).head;
  assert.throws(() => d.tick(db, { interventions: [add("first"), { kind: "add_item", id: "bad", x: 0, z: 0 }] }), /Invalid/);
  db.close();
  db = d.openStore(file);
  assert.deepEqual(d.inspectStore(db).head, before);
  assert.deepEqual(d.recover(db).quarantined, []);
  d.tick(db, { interventions: [add("first"), add("full")] });
  assert.equal(d.inspectStore(db).runtime.state.items.size, 1);
});
