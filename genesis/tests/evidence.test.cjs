const test=require("node:test"),assert=require("node:assert/strict");
const {load,prefix,query}=require("../experiments/evidence/inspect.cjs");
const external="previous.x !== before.x";
test("all 18 archived requests have a bounded pre-request projection",()=>{
  for(const [study,n] of [["g8",10],["g9",8]]){
    for(let slot=1;slot<=n;slot++){
      const view=load(study,slot);
      assert.ok(view.segments.every(s=>s.slot<slot));
      assert.doesNotMatch(JSON.stringify(view),/status|source|expected|correct|interval|usage|state|CNY/);
    }
  }
  assert.throws(()=>load("g9",9));
  assert.throws(()=>load("../g8",1));
});
test("a miss before the first reading has no event count",()=>{
  for(const [study,slot] of [["g8",1],["g9",8]]){
    const result=query(load(study,slot),"after.energy < before.energy");
    assert.equal(result.count,null);assert.equal(result.observed,0);
  }
});
test("pre-request evidence does not fill future, absent or rejected windows",()=>{
  const a=query(load("g9",4),external),b=query(load("g9",5),external);
  assert.equal(a.count,null);assert.equal(a.through,26);
  assert.deepEqual(a.hits,[{tick:25,observationSlot:3}]);
  assert.equal(b.count,2);
  assert.deepEqual(b.hits,[{tick:25,observationSlot:3},{tick:28,observationSlot:4}]);
  assert.equal(query(load("g9",5),"after.x > before.x").count,0);
  for(const slot of [2,7]){
    const clock=query(load("g9",slot),"!before.light && after.light");
    assert.equal(clock.count,null);
    assert.deepEqual(clock.hits.map(h=>h.tick),[23,30]);
  }
});
test("contrast within-tick events with between-tick changes",()=>{
  const view=load("g8",4);
  assert.equal(query(view,"after.x > before.x").count,0);
  assert.deepEqual(query(view,external).hits.map(h=>h.tick),[10,15]);
  assert.deepEqual(query(load("g8",7),"after.light").hits.map(h=>h.tick),[8,15,19]);
});
test("unobserved fields, writes, calls and non-boolean results are rejected",()=>{
  for(const expression of ["after.status","world.tick","before.x = 0","alert()","before.x","after.energy % 0","x".repeat(257)])
    assert.throws(()=>query(load("g9",5),expression));
});
test("sensitive metadata cannot become evidence, gaps and resets fail closed",()=>{
  const rows=require("node:fs").readFileSync(require("node:path").join(__dirname,"../experiments/g9/journal.jsonl"),"utf8").trim().split("\n").map(JSON.parse);
  const segment=rows.find(r=>r.task==="pair"&&r.trace);
  segment.trace[0].before.secret="PRIVATE_MARKER";
  assert.deepEqual(prefix("g9",5,rows),load("g9",5));
  segment.trace[0].before.tick++;
  assert.throws(()=>prefix("g9",5,rows));
  segment.trace[0].before.tick--;
  segment.compact_bytes=10;
  assert.throws(()=>prefix("g9",5,rows));
});
test("between-window events depend on carrying the prior window endpoint",()=>{
  const view=load("g9",5);
  const segment=view.segments[1];
  for(const {before,after} of segment.readings)before.x=after.x=14;
  const result=query(view,external);
  assert.deepEqual(result.hits,[{tick:25,observationSlot:3},{tick:27,observationSlot:4}]);
  const truncated=structuredClone(view);
  truncated.segments.shift();
  assert.throws(()=>query(truncated,external));
});
