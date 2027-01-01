// Original offline experiment. Provenance, version and limitations in README.md.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const world = require("../../creature-world.cjs");
const logos = require("../../creature-logos.cjs");
const dispatcher = require("../../creature-dispatcher.cjs");
const { tool } = require("../../creature-native.cjs");
const bytes = x => Buffer.byteLength(JSON.stringify(x));
const viewOf = rt => logos.projectLocalView(rt, "A");
const distance = p => Math.abs(p.dx) + Math.abs(p.dz);

function scene(side, visibility, spacing) {
  const c = side >> 1, bushes = [];
  if (spacing) {
    for (let dz = -c; dz <= c; dz += 1) {
      for (let dx = -c; dx <= c; dx += 1) {
        if ((dx || dz) && !(dx % spacing || dz % spacing))
          bushes.push({ id: "plant" + bushes.length, x: c + dx, z: c + dz, berries: 1 });
      }
    }
  }
  return { map: Array(side).fill(".".repeat(side)), visibility, halfLife: 1000,
    bodies: [{ id: "A", x: c, z: c }], bushes };
}

// Encode runs on each row without assuming a terrain alphabet, continuous coverage,
// or that visibility implies passability. Keep even extended reach exact.
function compact(view, radius, mode) {
  const terrain = new Map();
  const tiles = [], runs = [], nearby = [], groups = new Map();
  for (const t of view.tiles) {
    if (distance(t) <= radius) { tiles.push(t); continue; }
    if (mode === "overview") {
      const key = JSON.stringify([t.terrain, t.walkable]);
      if (!terrain.has(key)) terrain.set(key, { terrain:t.terrain, walkable:t.walkable, cells:0 });
      terrain.get(key).cells++;
      continue;
    }
    const prev = runs.at(-1);
    if (prev && prev.dz === t.dz && prev.toDx + 1 === t.dx &&
        prev.terrain === t.terrain && prev.walkable === t.walkable) prev.toDx++;
    else runs.push({ dz: t.dz, fromDx: t.dx, toDx: t.dx, terrain: t.terrain, walkable: t.walkable });
  }
  for (const e of view.nearby) {
    if (mode === 'runs' || e.dist <= radius) { nearby.push(e); continue; }
    const direction = Math.abs(e.dx) >= Math.abs(e.dz)
      ? (e.dx > 0 ? "east" : "west") : (e.dz > 0 ? "south" : "north");
    const key = JSON.stringify([direction, e.kind, e.takeable]);
    if (!groups.has(key)) groups.set(key, { direction, entities: 0, nearest: e });
    groups.get(key).entities++;
  }
  return { ...view, tiles, nearby, exactThroughDistance: radius, ...(mode === 'overview' ? {farTerrainCounts:[...terrain.values()]} : {farTileRunsInclusive:runs}),
    ...(mode !== 'runs' ? { farGroupsByDirectionKindTakeable: [...groups.values()] } : {}) };
}

function verify(view, candidate) {
  const expanded = candidate.tiles.slice();
  for (const { dz, fromDx, toDx, terrain, walkable } of candidate.farTileRunsInclusive || [])
    for (let dx = fromDx; dx <= toDx; dx++) expanded.push({ dx, dz, terrain, walkable });
  assert.deepEqual(candidate.tiles, view.tiles.filter(t => distance(t) <= candidate.exactThroughDistance));
  if (candidate.farTerrainCounts)
    assert.equal(candidate.farTerrainCounts.reduce((n,t) => n+t.cells, expanded.length), view.tiles.length);
  else assert.deepEqual(expanded.sort((a,b) => a.dz - b.dz || a.dx - b.dx), view.tiles);
  assert.deepEqual(candidate.self, view.self);
  const groups = candidate.farGroupsByDirectionKindTakeable;
  if (!groups) return assert.deepEqual(candidate.nearby, view.nearby);
  assert.deepEqual(candidate.nearby, view.nearby.filter(e => e.dist <= candidate.exactThroughDistance));
  assert.equal(groups.reduce((n,g) => n + g.entities, candidate.nearby.length), view.nearby.length);
  for (const g of groups) assert.ok(view.nearby.includes(g.nearest));
}

function request(view) {
  return { tools: [tool], messages: [{ role: "user",
    content: world.canonicalJson({ lang: "py", view, sensed: [] }) }] };
}

function rewrite(req, radius, mode, all = false) {
  return { ...req, messages: req.messages.map((msg, i) => {
    if (msg.role !== "user" || (!all && i !== req.messages.length - 1)) return msg;
    const payload = JSON.parse(msg.content);
    payload.view = compact(payload.view, radius, mode);
    return { ...msg, content: world.canonicalJson(payload) };
  }) };
}

// One immutable snapshot, static bushes only. Keep insertion order at a cell.
function indexBushes(rt) {
  const cells = new Map();
  for (const b of rt.state.bushes.values()) {
    const k = b.x + "," + b.z;
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(b);
  }
  return () => {
    const bushes = new Map(), a = rt.state.bodies.get("A"), r = a.visibility;
    for (let dz = -r; dz <= r; dz++) {
      const width = r - Math.abs(dz);
      for (let dx = -width; dx <= width; dx++)
        for (const b of cells.get((a.x + dx) + "," + (a.z + dz)) || []) bushes.set(b.id, b);
    }
    return viewOf({ ...rt, state: { ...rt.state, bushes } });
  };
}

function median(fn, batch) {
  fn();
  const samples = Array.from({ length: 7 }, () => {
    const start = performance.now();
    for (let i = 0; i < batch; i++) fn();
    return (performance.now() - start) / batch;
  });
  return +samples.sort((a,b) => a-b)[3].toFixed(4);
}

function bench(side, r, spacing) {
  const config = scene(side, r, spacing), rt = logos.createCreatureRuntime(config);
  const v = viewOf(rt), req = request(v), indexed = indexBushes(rt);
  assert.deepEqual(indexed(), v);
  for (const mode of ["runs","groups","overview"]) verify(v, compact(v, 2, mode));
  const batch = r <= 4 ? 30 : 1;
  console.log([side,r,spacing,config.bushes.length,v.tiles.length,v.nearby.length,
    bytes(req),bytes(rewrite(req,2,"runs")),bytes(rewrite(req,2,"groups")),bytes(rewrite(req,2,"overview")),
    median(() => viewOf(rt),batch),median(indexed,batch),median(() => indexBushes(rt),1),
    median(() => bytes(request(v)),batch),median(() => bytes(rewrite(req,2,"overview")),batch)].join(","));
}

function actions() {
  const cfg = scene(9, 0, 0);
  cfg.bushes.push({ id:"plant", x:5, z:4, berries:1 });
  const state = world.createWorld(cfg);
  world.stepTick(state, { A: () => ({ op:"harvest", dir:"east" }) });
  assert.equal(state.bodies.get("A").lastResult.ok, true);
  for (const [visibility, source, expected, grants = {}, x = 5] of [
    [0,'self.move(0,1)','move'], [0,'self.take("east")','no_target'],
    [0,'self.take("b-1")','no_target'], [1,'self.take("b-1")','harvest'],
    [1,'self.take(self.sense().nearby[0])','unauthorized',{ harvest:false }],
    [2,'self.take(self.sense().nearby[0])','inaccessible',{},6],
    [1,'self.take(self.sense().nearby[0])','harvest'],
  ]) {
    const config = structuredClone(cfg);
    config.visibility = visibility;
    config.bodies[0].grants = grants;
    config.bushes[0].x = x;
    const s = logos.runCreatureLogos(config, () => ({ source }), { totalTicks:1 });
    assert.ok(s.replayMatch);
    const result = s.state.bodies.get("A").lastResult;
    assert.equal(result.ok ? result.op : result.reason, expected);
  }
}

// Offline selection only. No new VM verb or extra visibility. No map-bound inference.
function inspectVisible(view, dx, dz, radius) {
  if (![dx,dz,radius].every(Number.isSafeInteger) || radius < 0)
    throw new Error("invalid region");
  const inside = p => Math.abs(p.dx-dx) + Math.abs(p.dz-dz) <= radius;
  const tiles = view.tiles.filter(inside);
  return { tick:view.tick, tiles, nearby:view.nearby.filter(inside),
    ...(tiles.length < 1+2*radius*(radius+1) ? { reason:"only visible cells returned" } : {}) };
}

function counterexamples() {
  const cfg = scene(21, 8, 0);
  const read = () => viewOf(logos.createCreatureRuntime(cfg));
  const summary = () => compact(read(), 2, "overview");
  cfg.bushes = [3,6].map(x => ({id:"secret"+x, x:x+10, z:10, berries:1}));
  const before = summary(), full = read();
  cfg.bushes[1].berries = 9;
  assert.notDeepEqual(read(), full);
  assert.deepEqual(summary(), before); // rich same-kind target lost
  cfg.bushes[1].berries = 0;
  assert.equal(summary().farGroupsByDirectionKindTakeable.length, 2);
  const visible = read();
  cfg.bushes.push({id:"hidden", x:19, z:10, berries:99});
  assert.deepEqual(read(), visible);
  assert.deepEqual(summary(), compact(visible,2,"overview"));
  const region = inspectVisible(read(),6,0,0);
  assert.equal(region.nearby[0].count,0);
  assert.equal(region.reason,undefined);
  const clipped = inspectVisible(read(),0,0,1000000);
  assert.equal(clipped.reason,"only visible cells returned");
  assert.deepEqual(clipped.nearby,visible.nearby);
  assert.deepEqual(clipped.tiles,visible.tiles);
  assert.equal(inspectVisible(read(),9,0,0).nearby.length,0);
  cfg.contact = 6;
  const exact = compact(read(), Math.max(2, cfg.contact), "overview");
  assert.equal(exact.nearby.length, 2);
  verify(read(), exact);
}

function drill() {
  for (const spacing of [8, 2, 1]) {
    const config = scene(93, 45, spacing), rt = logos.createCreatureRuntime(config);
    const target = viewOf(rt).nearby.at(-1);
    const source = `for e in self.sense().nearby:
    if e.dx == ${target.dx} and e.dz == ${target.dz}:
        return e`;
    do {
      logos.stepRuntime(rt, () => ({source}));
    } while (rt.state.tick < 20 && !["return","fault","horizon"].includes(rt.procs.get("A").status));
    const status = rt.procs.get("A").status;
    console.log("last target", spacing, status, rt.state.tick);
    if (spacing !== 1) assert.deepEqual(rt.returns.get("A"), target);
    else assert.equal(status, "horizon");
  }
}

function privacy() {
  for (const pickup of [false,true]) {
    const config = scene(9, 4, 0);
    config.manufacturing = true;
    config.halfLife = 4;
    config.cellCapacityStudy = {version:"slots-v2", piles:[]};
    config.bodies[0].grants = {pickup};
    config.bodies.push({id:"D", x:5,z:4,S:11});
    config.items = [{id:"inside",type:"stick",holder:"D",qty:7}];
    const rt = logos.createCreatureRuntime(config);
    world.stepTick(rt.state);
    const v = viewOf(rt), candidate = compact(v,2,"overview");
    verify(v,candidate);
    assert.ok(candidate.nearby.some(e => e.kind === "corpse"));
    assert.equal(candidate.nearby.some(e => e.contained && e.qty === 7),pickup);
    assert.equal(JSON.stringify(candidate).includes("stick"),pickup);
  }
}

function diversity() {
  const config = scene(41,16,0);
  config.items = [];
  for (let z=16; z<=23; z++)
    for (let x=24; x<=31; x++) config.items.push({type:"stick",x,z});
  for (const unique of [false,true]) {
    if (unique) config.items.forEach((it,i) => it.type = "material" + i);
    const v = viewOf(logos.createCreatureRuntime(config));
    assert.equal(v.nearby.length,64);
    console.log("64 items",unique ? "distinct":"same",bytes(request(v)),bytes(rewrite(request(v),2,"overview")));
  }
}

function native(config, turns) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "genesis-perception-"));
  const file = path.join(dir, "probe.db");
  let db;
  try {
    dispatcher.initStore(file, config, { historyStorage:"ledger" });
    db = dispatcher.openStore(file);
    for (let i = 0; i < turns; i++) {
      let req;
      const receipt = dispatcher.dispatchNativeWake(db, "A", input => {
        req = input;
        return { finish_reason:"tool_calls", message:{ role:"assistant", content:null,
          tool_calls:[{ id:"probe"+i, type:"function", function:{ name:"run",
            arguments:JSON.stringify({code:"return self.sense().nearby[0]"}) } }] } };
      });
      if (!i) assert.deepEqual(req, request(viewOf(logos.createCreatureRuntime(config))));
      else assert.deepEqual(JSON.parse(req.messages.at(-2).content).value,
        JSON.parse(req.messages.at(-4).content).view.nearby[0]);
      console.log("wake", config.visibility, i+1, bytes(req), bytes(rewrite(req,2,"overview")),
        bytes(rewrite(req,2,"overview",true)));
      dispatcher.deliverNativeWakeReply(db,receipt);
      dispatcher.tick(db);
    }
  } finally {
    db?.close();
    fs.rmSync(dir,{recursive:true,force:true});
  }
}

actions();
privacy();
diversity();
drill();
counterexamples();
console.log(process.version,process.platform,process.arch);
console.log("side,r,spacing,bushes,tiles,visible,requestB,runsB,groupsB,overviewB,viewMs,indexedMs,buildMs,encodeMs,rewriteMs");
for (const side of [21,91,183,365]) bench(side,4,4);
for (const r of [2,16,45,90]) for (const spacing of [0,8,2]) bench(183,r,spacing);
bench(183,90,1);
native(scene(41,16,4),5);
native(scene(183,90,8),5);
