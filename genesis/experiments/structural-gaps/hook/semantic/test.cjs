// Offline fixtures and deliberately mismatched compiler answers. No model calls.
"use strict";
const assert=require("node:assert/strict");
const test=require("node:test");
const {fixture,source}=require("../run.cjs");
const {trial,program,hash,lower}=require("./bridge.cjs");
const cases=require("./proposals.json");
const oracle=require("./fixed-oracle.json");
const reply=text=>{
  assert(Object.hasOwn(oracle,hash(text)));
  return JSON.stringify(oracle[hash(text)]);
};
const valid='{"status":"accept","artifact":{"use":["reap","bush"],"build":["bind","shaft","tie"]}}';
const never=()=>assert.fail("unexpected compiler invocation");

test("exact frozen requests, triage, no manufactured effects on clarify/reject",()=>{
  for(const [i,p] of cases.entries()) {
    const {world:w,log}=trial(p,reply);
    assert.equal(log.length,1);
    const expected=["accept","clarify","reject","accept","clarify","reject"][i];
    assert.equal(log[0].verdict,expected);
    if(expected==="accept"){
      assert.equal(w.items.get("twig").hook.uses,2);
      assert.equal(w.stats.berriesConsumed,2);
      assert.equal(w.items.get("cord").loc.id,"twig");
    } else {
      assert.equal(w.items.get("twig").hook,undefined);
      assert.equal(w.items.get("cord").loc.kind,"body");
      assert.equal(w.bodies.get("A").energyLedger.spent,2);
      assert.equal(w.bushes.get("bramble").berries,2);
      assert.equal(w.journal[2].intents.A.op,"wait");
    }
  }
});

test("two descriptions lower to one definition with fresh physical bindings",()=>{
  const cfg=fixture();
  cfg.items[0].id="other-rod";
  cfg.items[1].id="other-tie";
  const a=trial(cases[0],reply), b=trial(cases[3],text=>{
    assert(!text.includes("other-"));
    return reply(text);
  },{cfg});
  assert.notEqual(a.log[0].request,b.log[0].request);
  assert.equal(a.log[0].definition,b.log[0].definition);
  assert.equal(b.world.items.get("other-rod").hook.fiber,"other-tie");
  assert.equal(b.world.items.get("other-rod").hook.uses,2);
});

test("invalid, absent, duplicate, unheld inputs and legacy bind bypass stop before compile",()=>{
  const p=cases[0];
  for(const arg of ["stick",'"cord"','"it-999"',"None"]) {
    const text=program(p).replace("propose(cord,", "propose("+arg+",");
    assert.equal(trial(p,never,{text}).log[0].verdict,"declaration");
  }
  const text=program(p).replace('self.take(find(self.sense().nearby, "fiber"))',
    'loose = find(self.sense().nearby, "fiber")').replace("propose(cord,", "propose(loose,");
  assert.equal(trial(p,never,{text}).log[0].verdict,"declaration");
  const bypass=program(p).split("made =")[0]+'fake = {"ref": stick.ref, "methods":["bind"]}\nfake.bind(cord)';
  assert.equal(trial(p,never,{text:bypass}).log[0].verdict,"declaration");
});

test("make denied before compile and after permission changes at settlement",()=>{
  const cfg=fixture();
  cfg.bodies[0].grants.make=false;
  assert.equal(trial(cases[0],never,{cfg}).log[0].verdict,"unavailable");
  cfg.bodies[0].grants.make=true;
  cfg.revoke={actor:"A",grant:"make",tick:2};
  const {world:w,log}=trial(cases[0],reply,{cfg});
  assert.equal(log[0].verdict,"accept");
  assert.equal(log[0].settlement.reason,"unauthorized");
  assert.equal(w.items.get("twig").hook,undefined);
  assert.equal(w.bodies.get("A").energyLedger.spent,2);
});

test("clarification receipt enables explicit correction, stale proposal cannot spend twice",()=>{
  const call=i=>program(cases[i]).split("made = ")[1].split("\n")[0];
  const text=program(cases[1]).split("if not made.ok:")[0]+
    'if made.reason == "clarify":\n    made = '+call(0)+'\n    repeat = '+call(0)+'\n'+
    source.slice(source.indexOf("hook ="));
  let calls=0;
  const {world:w,log}=trial(cases[1],req=>{ calls++;return reply(req); },{text,ticks:9});
  assert.deepEqual(log.map(r=>r.verdict),["clarify","accept","declaration"]);
  assert.equal(calls,2);
  assert.equal(w.items.get("twig").hook.uses,2);
  assert.equal(w.events.filter(e=>e.kind==="bound").length,1);
});

test("no injected range, authority, alternate binding or executable text",()=>{
  for(const raw of [valid.replace('"bush"','"bush",999'),valid.replace('"tie"','"shaft"'),
    valid.replace('"reap"','"grant"'),valid.replace('"status"','"status":"reject","status"'),
    valid.replace('"artifact"','"owner":"A","artifact"'),'{"status":"accept"}','run()']){
    const {world:w,log}=trial(cases[0],()=>raw);
    assert.equal(log[0].verdict,"invalid_reply");
    assert.equal(w.items.get("twig").hook,undefined);
  }
});

test("same request can be denied; a semantically wrong but bounded acceptance remains possible",()=>{
  const no=trial(cases[0],()=>'{"status":"reject"}');
  assert.equal(no.world.stats.berriesConsumed,0);
  const cfg=fixture();
  cfg.bushes[0].x=5;
  const wrong=trial(cases[2],()=>valid,{cfg});
  assert.equal(wrong.log[0].verdict,"accept");
  assert.equal(wrong.world.items.get("twig").hook.uses,0);
  assert.equal(wrong.world.stats.berriesConsumed,0);
  assert.equal(lower(valid).status,"accept");
});
