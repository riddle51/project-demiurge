// Original offline prototype. Adapted from repair and the joint episode; see README.md.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const assert = require("node:assert/strict");
const vm = require("../../logos-creature-boundary/vm.cjs");
const { parsePy } = require("../../logos-creature-boundary/parse_py.cjs");
const adapter = require("../../creature-logos-integration-audit/adapter.cjs");
const source = fs.readFileSync(path.join(__dirname,"forager.logos"),"utf8");

function isolatedRepair() {
  const src = fs.readFileSync(path.join(__dirname,"../../creature-bootstrap-repair/sim.cjs"));
  assert.equal(createHash("sha256").update(src).digest("hex"),
    "5b8f5c8f349b8209bc87f3947f5614166754b53a26999fc4fabd931a6914adff");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"repair-hook-"));
  const file = path.join(dir,"sim.cjs");
  try {
    fs.writeFileSync(file,src);
    execFileSync("patch",["-s","-F0","sim.cjs","-i",path.join(__dirname,"hook.patch")],{cwd:dir});
    return require(file);
  } finally {
    fs.rmSync(dir,{recursive:true,force:true});
  }
}
const sim = isolatedRepair();

function fixture() {
  return {
    map:Array(6).fill("......"), visibility:4, contact:1,
    bodies:[["A",2,2],["B",4,3],["C",2,3]].map(([id,x,z]) =>
      ({ id,x,z,E:40,S:80,grants:{make:true,use:true} })),
    items:[{id:"twig",type:"stick",x:2,z:2},{id:"cord",type:"fiber",x:2,z:1}],
    bushes:[{id:"bramble",x:4,z:2,berries:2}]
  };
}
function view(obs,spawn,semantic) {
  const v = structuredClone(adapter.projectView(obs,spawn));
  for (const it of v.self.items) {
    if (it.kind !== "stick") continue;
    const raw = obs.inventory.find(x=>x.ref===it.ref);
    if (raw.uses === undefined) it.methods = [semantic ? "propose" : "bind"];
    else Object.assign(it,{ methods:["reap"], uses:raw.uses });
  }
  return adapter.deepFreeze(v);
}
function run({cfg=fixture(), programs=[source,"pass","pass"], ticks=7, semantic=null, check=()=>{}}={}) {
  const w = sim.createWorld(cfg);
  const procs = programs.map(text=>vm.start(vm.compileProgram(parsePy(text)),{fuel:512,maxTicks:24}));
  for (let t=0; t<ticks; t++) {
    const policies = {};
    const replies = new Map();
    for (const [i,b] of cfg.bodies.entries()) {
      policies[b.id] = obs => {
        const v = view(obs,b,semantic);
        const {intent,status} = vm.resume(procs[i],{sense:()=>v,allowInvent:false});
        assert.notEqual(status,"fault",procs[i].error);
        if (semantic && intent?.op === "invoke" && intent.method !== "reap") {
          const result = semantic(w,b.id,intent);
          if (result.intent) return result.intent;
          replies.set(b.id,{ok:false,op:"propose",reason:result.reason,tick:w.tick+1});
          return {op:"wait"};
        }
        return intent?.op === "invoke" ? intent : adapter.translateIntent(intent);
      };
    }
    sim.stepTick(w,policies);
    sim.verifyInvariants(w);
    for (const [i,b] of cfg.bodies.entries()) {
      const p = procs[i];
      if (["awaiting_settlement","preempted"].includes(p.status))
        vm.deliver(p,replies.get(b.id) ?? adapter.normalizeReceipt(w.bodies.get(b.id).lastResult,w.tick));
    }
    check(w,t);
  }
  assert.deepEqual(sim.replay(cfg,w.journal),w);
  return w;
}
if (require.main === module) {
  const w = run();
  const a = w.bodies.get("A");
  assert.equal(w.stats.berriesConsumed,2);
  assert.equal(w.items.get("twig").hook.uses,2);
  console.log(JSON.stringify({ticks:w.tick,spent:a.energyLedger.spent,intake:a.energyLedger.intake,
    items:[...w.items.values()],remaining:w.bushes.get("bramble").berries,replay:true}));
}
module.exports={run,fixture,sim,source};
