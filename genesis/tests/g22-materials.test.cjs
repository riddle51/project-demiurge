const test = require("node:test");
const assert = require("node:assert/strict");
test("G22 | local motion, construction costs and held-out assembly search",()=>{
  const actual = require("../experiments/g22/probe.cjs")();
  assert.deepStrictEqual(actual,require("../experiments/g22/offline.json"));
  console.log("G22",actual.search.map(x=>x.hits));
});
