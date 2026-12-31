'use strict';
// Characterization probes. A pass means the baseline defect was reproduced.
const test = require('node:test');
const assert = require('node:assert/strict');
const q = require('../async-runtime-queue/queue.cjs');
const c = require('../async-runtime-queue/checkpoint.cjs');
const f = require('../async-runtime-queue/frozen_samples.cjs');
const copy = x => JSON.parse(JSON.stringify(x));
const cfg = f.exp4RepairScenario();

test('01 replayed recovery admits an earlier harvest and rejects current wait', () => {
  const raw = copy(c.serializeCheckpoint(q.createRuntime(f.permissionContentionScenario(),
    {wakeKind:'wake_intent'})));
  const calls = [];
  function recover() {
    const rt = c.restoreCheckpoint(copy(raw), {
      recoveryPolicy:'fail_inflight_and_requeue',
      worker:{submit(j) {
        if (j.actorId === 'A') {
          const {jobId,actorId,epoch,runGeneration} = j;
          calls.push({jobId,actorId,epoch,runGeneration});
        }
      }}
    });
    q.stepRuntimeTick(rt);
    return rt;
  }
  recover();
  const rt = recover();
  const old = q.processReceipt(rt,{...calls[0],receiptId:'old',ok:true,intent:{op:'harvest',dir:'east'}});
  const current = q.processReceipt(rt,{...calls[1],receiptId:'current',ok:true,intent:{op:'wait'}});
  const result = q.stepRuntimeTick(rt).actors.A.lastResult;
  assert.equal(result.op, 'harvest');
  assert.equal(result.ok, true);
  assert.equal(current.reason, 'duplicate_job_terminal');
  assert.deepEqual(calls[0],calls[1]);
  assert(old.accepted && !current.accepted && rt.world.stats.berriesHarvested === 1);
});

test('02 fresh scripted worker collides with saved receipt IDs', () => {
  const worker = () => f.createScriptedMockWorker(()=>({delayTicks:0}));
  const a = q.createRuntime(cfg,{wakeKind:'wake_intent',worker:worker()});
  q.stepRuntimeTick(a);
  const b = c.restoreCheckpoint(copy(c.serializeCheckpoint(a)),{worker:worker()});
  assert.equal(q.stepRuntimeTick(a).actors.A.mode, 'queued_intent');
  assert.equal(q.stepRuntimeTick(b).actors.A.mode, 'wait_awaiting_wake');
  const duplicates = b.auditLog.filter(x=>x.reason==='duplicate');
  assert.deepEqual(duplicates.map(x => x.receiptId), ['rcpt-1','rcpt-2','rcpt-3']);
});

test('03 VM alias lost despite equal runtime digests', () => {
  const source = `a = self.sense()
b = a
self.wait()
if a == b:
    self.move("north")
else:
    self.wait()
`;
  const a = q.createRuntime(cfg,{worker:f.createScriptedMockWorker(
    ()=>({delayTicks:0,receiptOverrides:{source,lang:'py'}}))});
  q.stepRuntimeTick(a);
  const b = c.restoreCheckpoint(copy(c.serializeCheckpoint(a)));
  assert.equal(c.completeRuntimeDigest(a),c.completeRuntimeDigest(b));
  const actions = [a,b].map(rt=>q.stepRuntimeTick(rt).actors.A.intent);
  assert.deepEqual(actions, [{op:'move',dir:'north'},{op:'wait'}]);
});

test('04 halfLife changes future S under equal world digests', () => {
  const worlds = [4,8].map(halfLife=>q.createRuntime({...cfg,halfLife}));
  assert.equal(...worlds.map(r=>c.completeWorldDigest(r.world)));
  const values = worlds.map(r=>{
    q.runDeterministic(r,{ticks:2});
    return r.world.bodies.get('A').S;
  });
  assert.notEqual(...values);
});

test('05 worker can read a peer after its own dispatch tick', () => {
  let readLater;
  const rt = q.createRuntime(cfg, {worker: {
    submit(job, deliver, runtime) {
      if (job.actorId !== 'A') return;
      assert.equal(job.dispatchTick, 0);
      assert(Object.isFrozen(job.payload));
      readLater = () => [runtime.world.tick, runtime.world.bodies.get('B').S];
    }
  }});
  const initial = rt.world.bodies.get('B').S;
  q.runDeterministic(rt, {ticks:2});
  const [tick, peerS] = readLater();
  assert.equal(tick, 2);
  assert.notEqual(peerS, initial);
  assert.equal(peerS, rt.world.bodies.get('B').S);
});
