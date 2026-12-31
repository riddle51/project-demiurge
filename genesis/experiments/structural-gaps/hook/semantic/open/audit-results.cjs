// Original aggregate consistency audit. No replay, pilot, private files or network.
"use strict";
const assert = require("node:assert/strict");
const {slots} = require("./RESULTS_REDACTED.json");
const labels = require("./labels.json");
const orders = require("./orders.json");
assert.deepEqual(Object.keys(slots),Object.keys(labels));
const rows = Object.values(slots);
for (const [n,row] of Object.entries(slots)) {
  const o=row.outcome, q=orders[n-1];
  assert.equal(row.expected,labels[n]);
  assert.equal(row.label_match,o.verdict===row.expected);
  assert.equal(row.false_accept,o.verdict==="accept" && row.expected!=="accept");
  assert(o.legal && o.error===null);
  assert.equal(o.bound,o.verdict==="accept");
  if(o.bound){
    assert(o.conserved && o.replay && o.variants===q.U);
    assert.equal(o.units,o.sites+o.links);
    assert.equal(o.spent,o.units+o.moves);
    assert(o.units<=q.U && o.spent<=q.E && o.ticks<=q.T);
    assert.equal(o.checkpoints.length,q.C);
    assert.equal(o.success,o.checkpoints.every(Boolean));
  }
  assert.equal(row.fixture_pass,row.label_match && (!o.bound||o.success));
  assert.equal(row.blind.length,2);
  for (const [pred,review] of row.blind) {
    assert.equal(pred,row.expected);
    assert.equal(review,row.fixture_pass?"pass":"fail");
  }
}
const built=rows.filter(r=>r.outcome.bound);
console.log({classified:rows.filter(r=>r.label_match).length,
  passed:rows.filter(r=>r.fixture_pass).length, bound:built.length,
  achieved:built.filter(r=>r.outcome.success).length,
  failed:Object.keys(slots).filter(n=>!slots[n].fixture_pass), reruns:0});
