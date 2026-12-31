'use strict';
// Run from the 96a822b repository root via node - (see report).
const test = require('node:test');
const assert = require('node:assert/strict');
const q = require('./genesis/experiments/async-runtime-queue/queue.cjs');
const c = require('./genesis/experiments/async-runtime-queue/checkpoint.cjs');
const f = require('./genesis/experiments/async-runtime-queue/frozen_samples.cjs');
const copy = x => JSON.parse(JSON.stringify(x));
const cfg = f.exp4RepairScenario();

const tick = q.stepRuntimeTick;
const run = (rt,ticks) => q.runDeterministic(rt,{ticks});
const capture = calls => ({submit(job) { if(job.actorId === 'A') calls.push(job); }});
const harvest = job => ({...job,receiptId:'old',ok:true,intent:{op:'harvest',dir:'east'}});
const reconcile = (rt,decision) => q.reconcileUnknownJob(rt,'A','wake',decision);

test('01 stale attempt rejected, current wait succeeds', () => {
  const raw = copy(c.serializeCheckpoint(q.createRuntime(f.permissionContentionScenario(),{wakeKind:'wake_intent'})));
  const calls = [];
  const restore = () => c.restoreCheckpoint(copy(raw),{worker:capture(calls)});
  tick(restore());
  const b = restore();
  tick(b);
  const [old,now] = calls;
  assert.equal(old.runGeneration,2);
  assert.equal(now.runGeneration,2);
  for(const key of ['incarnationId','jobId']) assert.notEqual(old[key],now[key]);
  assert.equal(old.idempotencyKey,now.idempotencyKey);
  for(const key of ['receiptId','jobId','actorId','incarnationId','runGeneration','epoch','idempotencyKey']) {
    const partial = harvest(now);
    delete partial[key];
    assert.equal(q.processReceipt(b,partial).reason,'missing_identity');
  }
  assert.equal(q.processReceipt(b,harvest(old)).reason,'stale_incarnation');
  assert(q.processReceipt(b,{...now,receiptId:'current',ok:true,intent:{op:'wait'}}).accepted);
  assert.equal(tick(b).actors.A.lastResult.op,'wait');
  assert.equal(b.world.stats.berriesHarvested,0);
});

test('02 fresh scripted worker can reuse saved receipt IDs', () => {
  const worker = () => f.createScriptedMockWorker(()=>({delayTicks:0}));
  const a = q.createRuntime(cfg,{wakeKind:'wake_intent',worker:worker()});
  q.stepRuntimeTick(a);
  const b = c.restoreCheckpoint(copy(c.serializeCheckpoint(a)),{worker:worker()});
  assert.equal(q.stepRuntimeTick(a).actors.A.mode, 'queued_intent');
  assert.equal(q.stepRuntimeTick(b).actors.A.mode, 'queued_intent');
  const duplicates = b.auditLog.filter(x=>x.reason==='duplicate');
  assert.equal(duplicates.length,0);
  for(const slot of b.creatures.values()) assert.equal(slot.stats.wakesAccepted,2);
});

test('03 live VM snapshot refused', () => {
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
  assert.throws(()=>c.serializeCheckpoint(a),/UNSUPPORTED_MID_VM_CHECKPOINT/);
});

test('04 halfLife changes future S under distinct world digests', () => {
  const worlds = [4,8].map(halfLife=>q.createRuntime({...cfg,halfLife}));
  assert.notEqual(...worlds.map(r=>c.completeWorldDigest(r.world)));
  const values = worlds.map(r=>{
    q.runDeterministic(r,{ticks:2});
    return r.world.bodies.get('A').S;
  });
  assert.notEqual(...values);
});

test('05 no runtime argument', () => {
  let received;
  const rt = q.createRuntime(cfg,{worker:{submit(...args){if(args[0].actorId==='A') received=args;}}});
  run(rt,2);
  assert.equal(received.length,2);
  assert(Object.isFrozen(received[0]) && Object.isFrozen(received[0].payload.view));
  assert.equal(received[0].dispatchTick,0);
  assert.equal(typeof received[1],'function');
});

test('06 reconciled harvest settles once, next job stays quarantined', () => {
  const config = f.permissionContentionScenario();
  config.bushes[0].berries = config.bushes[0].max = 2;
  const calls = [];
  const rt = q.createRuntime(config,{worker:capture(calls),wakeKind:'wake_intent',timeoutTicks:1});
  run(rt,3);
  assert.equal(calls.length,1);
  const decision = {outcome:'apply_reconciled',receipt:harvest(calls[0])};
  for(const key of ['receiptId','incarnationId','jobId','idempotencyKey','actorId','epoch']) {
    const partial = copy(decision);
    delete partial.receipt[key];
    assert.equal(reconcile(rt,partial).reason,'missing_reconcile_identity');
  }
  assert(reconcile(rt,decision).ok);
  assert(!reconcile(rt,decision).ok);
  tick(rt);
  assert.equal(rt.world.stats.berriesHarvested,1);
  run(rt,3);
  assert.equal(calls.length,2);
  assert.notEqual(calls[1].idempotencyKey,calls[0].idempotencyKey);
  assert.equal(q.processReceipt(rt,decision.receipt).accepted,false);
  assert.equal(reconcile(rt,decision).reason,'reconcile_job_mismatch');
  tick(rt);
  assert.equal(rt.world.stats.berriesHarvested,1);
  assert.equal(rt.creatures.get('A').unresolvedWake.jobId,calls[1].jobId);
});

test('07 stale confirmed_absent cannot release a later unknown job', () => {
  const calls = [];
  const rt = q.createRuntime(cfg,{worker:capture(calls),wakeKind:'wake_intent',timeoutTicks:1});
  run(rt,3);
  const decision = {outcome:'confirmed_absent',jobId:calls[0].jobId,idempotencyKey:calls[0].idempotencyKey};
  assert(reconcile(rt,decision).ok);
  run(rt,3);
  assert.equal(calls.length,2);
  assert.equal(reconcile(rt,decision).reason,'reconcile_job_mismatch');
  for(const outcome of ['confirmed_absent','confirmed_failed']) {
    for(const key of ['jobId','idempotencyKey']) {
      const partial = {...calls[1],outcome};
      delete partial[key];
      assert.equal(reconcile(rt,partial).reason,'missing_reconcile_identity');
    }
  }
  tick(rt);
  assert.equal(calls.length,2);
  assert.equal(rt.creatures.get('A').unresolvedWake.jobId,calls[1].jobId);
});

test('08 no-ledger control: crash quarantine holds, repeated restore of one absence decision dispatches twice', () => {
  const calls = [];
  const a = q.createRuntime(cfg,{worker:capture(calls),wakeKind:'wake_intent'});
  tick(a);
  const raw = copy(c.serializeCheckpoint(a));
  for(let i=0;i<2;i++) {
    const b = c.restoreCheckpoint(copy(raw),{worker:capture(calls)});
    run(b,3);
    assert.equal(calls.length,1+i);
    assert.equal(reconcile(b,{outcome:'confirmed_absent'}).reason,'missing_reconcile_identity');
    const decision = {...calls[0],outcome:'confirmed_absent'};
    assert(reconcile(b,decision).ok);
    assert(!reconcile(b,decision).ok);
    tick(b);
  }
  assert.equal(calls.length,3);
  assert.deepEqual(calls[1].payload,calls[2].payload);
  assert.equal(calls[1].idempotencyKey,calls[2].idempotencyKey);
  assert.notEqual(calls[1].jobId,calls[2].jobId);
  assert.notEqual(calls[1].incarnationId,calls[2].incarnationId);

  // Later re-observation changes both request and key.
  const later = c.restoreCheckpoint(copy(raw),{worker:capture(calls)});
  run(later,4);
  assert(reconcile(later,{...calls[0],outcome:'confirmed_absent'}).ok);
  tick(later);
  assert.notDeepEqual(calls[1].payload,calls[3].payload);
  assert.notEqual(calls[1].idempotencyKey,calls[3].idempotencyKey);
});

test('09 missing logical key cannot settle a harvest', () => {
  const calls = [];
  const rt = q.createRuntime(f.permissionContentionScenario(),{
    wakeKind:'wake_intent',worker:capture(calls)
  });
  tick(rt);
  const receipt = harvest(calls[0]);
  delete receipt.idempotencyKey;
  assert.equal(q.processReceipt(rt,receipt).reason,'missing_identity');
  tick(rt);
  assert.equal(rt.world.stats.berriesHarvested,0);
  assert(q.processReceipt(rt,harvest(calls[0])).accepted);
  tick(rt);
  assert.equal(rt.world.stats.berriesHarvested,1);
});

test('10 ambiguous failure stays quarantined beyond timeout', async () => {
  for(const sync of [false,true]) {
    const sent = [];
    const worker = {submit(job) {
      if(job.actorId !== 'A') return;
      sent.push(job);
      const err = new Error('mock response lost after acceptance');
      if(sync) throw err;
      return Promise.reject(err);
    }};
    const w = q.createRuntime(cfg,{wakeKind:'wake_intent',worker,timeoutTicks:3});
    tick(w);
    await new Promise(resolve => setImmediate(resolve));
    run(w,8);
    assert.equal(sent.length,1);
    assert.equal(w.creatures.get('A').unresolvedWake.jobId,sent[0].jobId);
    assert.equal(w.queue.jobs.get(sent[0].jobId).status,'unknown_outcome_failed');
  }
});

test('11 declared real worker and opt-in rejected at create and restore', () => {
  let submits = 0;
  const raw = copy(c.serializeCheckpoint(q.createRuntime(cfg)));
  for(const flags of [{worker:{isRealModel:true,submit(){submits++;}}},
    {allowRealModel:true,worker:{submit(){submits++;}}}]) {
    assert.throws(()=>q.createRuntime(cfg,flags),/EXTERNAL_EXECUTION_DISABLED/);
    assert.throws(()=>c.restoreCheckpoint(copy(raw),flags),/EXTERNAL_EXECUTION_DISABLED/);
  }
  assert.equal(submits,0);
});

test('12 shared mock ledger blocks outbound replay and old decision', () => {
  const calls = [];
  const dispatchLedger = q.createDispatchLedger();
  const options = {worker:capture(calls),dispatchLedger};
  const a = q.createRuntime(cfg,{...options,wakeKind:'wake_intent'});
  const before = copy(c.serializeCheckpoint(a));
  tick(a);
  const pending = copy(c.serializeCheckpoint(a));
  const restore = raw => c.restoreCheckpoint(copy(raw),options);
  const replay = restore(before);
  tick(replay);
  assert.equal(calls.length,1);
  assert(dispatchLedger.blockedSubmits.some(x=>x.priorJobId===calls[0].jobId));
  const decision = {...calls[0],outcome:'confirmed_absent'};
  const first = restore(pending);
  assert(reconcile(first,decision).ok);
  tick(first);
  assert.equal(calls.length,2);
  const second = restore(pending);
  assert.equal(reconcile(second,decision).reason,'already_reconciled_in_ledger');
  run(second,4);
  assert.equal(calls.length,2);
});
