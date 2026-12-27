const test=require("node:test"),assert=require("node:assert/strict");
const legacy=require("../experiments/g10/query.cjs").query;
const {query}=require("../experiments/g12/query.cjs");
const rows=require("node:fs").readFileSync(require("node:path").join(__dirname,"../experiments/g11/journal.jsonl"),"utf8").trim().split("\n").map(JSON.parse);
const data=task=>rows.find(r=>r.task===task&&r.visible).visible;
test("G12 classified failures preserve all G10 answers and rejection codes",()=>{
  for(const [expression,stage,flag] of [
    ["before.PRIVATE_MARKER","member"],["PRIVATE_MARKER.x","namespace"],
    ["PRIVATE_MARKER","bare_name"],["after.x == 7","trailing","loose"],
    ["after.x / 2","lex","divide"],["previous.x%0","mod_zero","mod"],
    ["after.x","non_boolean"],["after.x >","operand"],
    ["before.x === 13","ok","strict"],["Math.abs(after.x)","namespace","call"],
    ["after[0]","lex","index"],["current.x","namespace"],
    ["true // PRIVATE_MARKER","ok"],["'PRIVATE_MARKER'","lex","opaque"]
  ]){
    const input={visible:data("pair"),expression};
    const {diagnostic,...answer}=query(input);
    assert.deepEqual(answer,legacy(input));
    assert.equal(diagnostic.stage,stage,expression);
    if(flag)assert.ok(diagnostic.flags.includes(flag));
    assert.ok(!JSON.stringify(diagnostic).includes("PRIVATE_MARKER"));
    if(flag==="strict")assert.ok(!diagnostic.flags.includes("loose"));
  }
});
test("G12 same visible grants, no archive, no terminal alias, no cross-device bindings",()=>{
  const visible=data("clock");
  for(const expression of ["!after.light","previous.energy > before.energy","before.light * 2","x".repeat(257),"after.x","after.energy !== 0","true;"]){
    const {diagnostic,...answer}=query({visible,expression});
    assert.deepEqual(answer,legacy({visible,expression}));
  }
  assert.equal(query({visible,expression:"after.x"}).diagnostic.stage,"member");
  assert.throws(()=>query({visible:{...visible,current:visible.trace.at(-1).after},expression:"true"}));
  assert.throws(()=>query({visible,archive:{},expression:"true"}));
});
