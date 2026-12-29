const test=require("node:test");
const assert=require("node:assert/strict");
test("F1 | G22 and frozen workspace external checks",()=>{
  const actual=require("../experiments/f1/verify.cjs")();
  const old=require("../experiments/f1/baseline.cjs")();
  assert.deepEqual(actual,require("../experiments/f1/evidence.json"));
  assert.deepEqual(old.slice(0,2),actual.F09.slice(0,2).map(rows=>rows.map(r=>[r.t,r.E,...r.totals])));
  console.log("F1 verified",Object.keys(actual));
});
